package app.zhixu;

import android.content.SharedPreferences;
import android.os.Bundle;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * 本地机密安全存储桥（WebView → AndroidKeyStore）。
 *
 * 方案：在 AndroidKeyStore 中生成一条 AES-256/GCM 对称密钥（别名固定），
 * 写入时加密机密正文，IV 与密文以 Base64 存入普通 SharedPreferences；
 * 读取时用 Keystore 内密钥解密。密钥材料本身不导出、不落普通存储。
 *
 * 边界说明：这是 Keystore 包裹的软件密钥封装，不等于 StrongBox 硬件级保护；
 * 实机加解密行为需在设备上验证（本工程未做真机验证，见交付报告）。
 * Web/PWA 环境不经过本插件，bridge 层不伪称安全。
 */
@CapacitorPlugin(name = "SecureStore")
public class SecureStorePlugin extends Plugin {

    private static final String KEYSTORE_PROVIDER = "AndroidKeyStore";
    private static final String KEY_ALIAS = "zhixu_secure_key";
    private static final String PREFS_NAME = "zhixu_secure_store";
    private static final int GCM_TAG_BITS = 128;
    private static final String IV_SUFFIX = ".iv";
    private static final String CT_SUFFIX = ".ct";

    private SecretKey getOrCreateKey() throws Exception {
        KeyStore ks = KeyStore.getInstance(KEYSTORE_PROVIDER);
        ks.load(null);
        if (ks.containsAlias(KEY_ALIAS)) {
            return (SecretKey) ks.getKey(KEY_ALIAS, null);
        }
        KeyGenerator kg = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE_PROVIDER);
        KeyGenParameterSpec spec = new KeyGenParameterSpec.Builder(
                KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build();
        kg.init(spec);
        return kg.generateKey();
    }

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences(PREFS_NAME, 0);
    }

    @PluginMethod
    public void set(PluginCall call) {
        try {
            String key = call.getString("key");
            String value = call.getString("value");
            if (key == null) {
                call.reject("key required");
                return;
            }
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey());
            byte[] iv = cipher.getIV();
            byte[] cipherText = cipher.doFinal((value == null ? "" : value).getBytes("UTF-8"));
            prefs().edit()
                    .putString(key + IV_SUFFIX, Base64.encodeToString(iv, Base64.NO_WRAP))
                    .putString(key + CT_SUFFIX, Base64.encodeToString(cipherText, Base64.NO_WRAP))
                    .apply();
            call.resolve();
        } catch (Exception e) {
            call.reject("secure-set: " + e.getMessage());
        }
    }

    @PluginMethod
    public void get(PluginCall call) {
        try {
            String key = call.getString("key");
            if (key == null) {
                call.reject("key required");
                return;
            }
            String ivB64 = prefs().getString(key + IV_SUFFIX, null);
            String ctB64 = prefs().getString(key + CT_SUFFIX, null);
            JSObject ret = new JSObject();
            if (ivB64 == null || ctB64 == null) {
                ret.put("value", null);
                call.resolve(ret);
                return;
            }
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, getOrCreateKey(),
                    new GCMParameterSpec(GCM_TAG_BITS, Base64.decode(ivB64, Base64.NO_WRAP)));
            byte[] plain = cipher.doFinal(Base64.decode(ctB64, Base64.NO_WRAP));
            ret.put("value", new String(plain, "UTF-8"));
            call.resolve(ret);
        } catch (Exception e) {
            // 密钥被撤销 / 密文损坏：返回 null，由上层按未保存处理，不抛崩溃。
            JSObject ret = new JSObject();
            ret.put("value", null);
            call.resolve(ret);
        }
    }

    @PluginMethod
    public void remove(PluginCall call) {
        String key = call.getString("key");
        if (key != null) {
            prefs().edit()
                    .remove(key + IV_SUFFIX)
                    .remove(key + CT_SUFFIX)
                    .apply();
        }
        call.resolve();
    }
}
