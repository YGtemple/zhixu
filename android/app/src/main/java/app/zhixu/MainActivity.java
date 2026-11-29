package app.zhixu;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // 自定义本地插件须在 super.onCreate 装配 bridge 之前注册。
        registerPlugin(SecureStorePlugin.class);
        super.onCreate(savedInstanceState);
    }
}
