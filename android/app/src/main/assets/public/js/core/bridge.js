/**
 * 原生能力适配层（Capacitor 插件 ↔ Web 回落）。
 *
 * 设计边界：
 * - 视图层只调用本模块的 notify / saveFile / share / requestNotifyPermission /
 *   cancelNotification，不直接耦合具体插件名；插件缺失或调用失败时回落浏览器
 *   等价能力，并标注通道（native / web / none）。
 * - 浏览器（PWA）环境下 `window.Capacitor` 不存在，全部走 Web 回落；
 *   Android 壳内由 Capacitor 注入全局代理，调用已安装的原生插件。
 * - 本模块不伪造实机能力：返回值带 `channel`，报告与 UI 据此如实标注，
 *   不把 Web 回落说成原生通知/分享。
 * - 工厂化：`createBridge(env)` 可注入假 Capacitor 与浏览器全局，便于单元桩测试；
 *   默认实例从全局环境解析。
 */

function resolveCap(cap) {
  if (cap) return cap;
  const g = typeof globalThis !== 'undefined' ? globalThis : {};
  return (typeof window !== 'undefined' && window.Capacitor) ? window.Capacitor : (g.Capacitor || null);
}

/**
 * 创建适配层实例。
 * @param {object} [env] 测试可注入：cap（假 Capacitor 全局）、Notification、navigator、
 *   document、Blob、URL；缺省取浏览器全局。
 */
export function createBridge(env = {}) {
  const cap = resolveCap(env.cap);
  const NotificationCtor = env.Notification || (typeof Notification !== 'undefined' ? Notification : undefined);
  const navigatorRef = env.navigator || (typeof navigator !== 'undefined' ? navigator : undefined);
  const documentRef = env.document || (typeof document !== 'undefined' ? document : undefined);
  const BlobCtor = env.Blob || (typeof Blob !== 'undefined' ? Blob : undefined);
  const URLRef = env.URL || (typeof URL !== 'undefined' ? URL : undefined);

  const isNative = !!(cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform());

  const runtime = {
    /** 是否运行在 Capacitor 原生壳内（否则为浏览器 Web/PWA）。 */
    native: isNative,
    platform: cap && typeof cap.getPlatform === 'function' ? cap.getPlatform() : 'web',
    hasPlugin(name) {
      return !!(cap && cap.Plugins && cap.Plugins[name]);
    }
  };

  function plugin(name) {
    return cap && cap.Plugins ? cap.Plugins[name] : null;
  }

  /** 触发浏览器 Blob 下载（Web 回落路径）。 */
  function webDownload(name, content, mime) {
    if (!documentRef || !BlobCtor || !URLRef) return;
    const blob = new BlobCtor([content], { type: mime || 'application/octet-stream' });
    const url = URLRef.createObjectURL(blob);
    const a = documentRef.createElement('a');
    a.href = url;
    a.download = name;
    documentRef.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URLRef.revokeObjectURL(url), 1000);
  }

  /**
   * 申请通知权限。
   * @returns {Promise<{channel:string, permission:string}>}
   */
  async function requestNotifyPermission() {
    const ln = plugin('LocalNotifications');
    if (ln && isNative) {
      try {
        const res = await ln.requestPermission();
        return { channel: 'native', permission: res && res.granted ? 'granted' : 'denied' };
      } catch { /* 回落 Web 判定 */ }
    }
    if (NotificationCtor) {
      let p = NotificationCtor.permission;
      if (p === 'default') {
        try { p = await NotificationCtor.requestPermission(); } catch { p = NotificationCtor.permission; }
      }
      return { channel: 'web', permission: p };
    }
    return { channel: 'none', permission: 'unsupported' };
  }

  /**
   * 发送通知。
   * @param {{title:string, body?:string, scheduleAt?:number, id?:number}} opts
   *  - native：LocalNotifications.schedule，`scheduleAt` 为时间戳时定时调度；
   *  - web：仅在已授权时立即弹出 Notification（不保证后台送达）；
   *  - 都不可用返回 channel='none'。
   */
  async function notify({ title, body, scheduleAt, id } = {}) {
    const ln = plugin('LocalNotifications');
    if (ln && isNative) {
      try {
        const notification = {
          id: id || Math.floor(Math.random() * 1_000_000_000),
          title: title || '智序',
          body: body || ''
        };
        if (scheduleAt) notification.schedule = { at: new Date(scheduleAt) };
        await ln.schedule({ notifications: [notification] });
        return { channel: 'native' };
      } catch { /* 继续回落 Web */ }
    }
    if (NotificationCtor && NotificationCtor.permission === 'granted') {
      try {
        new NotificationCtor(title || '智序', { body: body || '' });
        return { channel: 'web' };
      } catch { /* ignore */ }
    }
    return { channel: 'none' };
  }

  /**
   * 列取插件侧当前 pending（已调度未送达）的通知 id，用于启动对账。
   * - native：LocalNotifications.getPendingNotifications，读取 notifications[].id；
   *   插件缺失回落 none/web；插件调用抛错时返回 `failed: true` 与空列表，
   *   供上层判定「读取异常」并保留注册表现状，不把空清单误当对账结果。
   * - web：无后台通知调度，恒返回空列表。
   * @returns {Promise<{channel:string, ids:number[], failed?:boolean}>}
   */
  async function listScheduled() {
    const ln = plugin('LocalNotifications');
    if (ln && isNative) {
      try {
        const res = await ln.getPendingNotifications();
        const ids = (res && Array.isArray(res.notifications) ? res.notifications : [])
          .map((n) => (n && Number.isInteger(n.id) ? n.id : null))
          .filter((x) => x != null);
        return { channel: 'native', ids };
      } catch { return { channel: 'native', ids: [], failed: true }; }
    }
    return { channel: isNative ? 'none' : 'web', ids: [] };
  }

  /** 取消指定 id 的原生待发通知（Web 回落为空操作，由上层清理去重键）。 */
  async function cancelNotification(id) {
    const ln = plugin('LocalNotifications');
    if (ln && isNative && id != null) {
      try { await ln.cancel({ ids: [id] }); return { channel: 'native' }; } catch { /* ignore */ }
    }
    return { channel: isNative ? 'none' : 'web' };
  }

  /**
   * 保存导出文件。
   * @param {{name:string, content:string, mime?:string}} opts
   * @returns {Promise<{channel:string, uri?:string}>}
   *  - native：Filesystem.writeFile 写入应用 Documents 目录，返回文件 uri；
   *  - web：Blob 触发浏览器下载。
   */
  async function saveFile({ name, content, mime } = {}) {
    const fs = plugin('Filesystem');
    if (fs && isNative) {
      try {
        const res = await fs.writeFile({
          path: name,
          data: content,
          directory: 'DOCUMENTS', // Filesystem.Documents 的枚举值
          recursive: true
        });
        return { channel: 'native', uri: res && res.uri };
      } catch { /* 继续回落 Web 下载 */ }
    }
    webDownload(name, content, mime);
    return { channel: 'web' };
  }

  /**
   * 调用系统分享面板。
   * @param {{title?:string, text?:string, url?:string, fileUri?:string}} opts
   * @returns {Promise<{channel:string}>}
   *  - native：Share.share（可带 files 外发文件 uri）；web：navigator.share（可用时），
   *    否则 none（由上层提示可先导出）。
   */
  async function share({ title, text, url, fileUri } = {}) {
    const sh = plugin('Share');
    if (sh && isNative) {
      try {
        const payload = { title: title || '', text: text || '' };
        if (url) payload.url = url;
        if (fileUri) payload.files = [fileUri];
        await sh.share(payload);
        return { channel: 'native' };
      } catch { /* 用户取消或插件不可用，回落 Web */ }
    }
    if (navigatorRef && typeof navigatorRef.share === 'function') {
      try {
        await navigatorRef.share({ title, text, url });
        return { channel: 'web' };
      } catch { /* 用户取消 */ }
    }
    return { channel: 'none' };
  }

  /**
   * 安全写入小体积机密（如 API Key）。
   * - native：调用本机 SecureStore 插件（AndroidKeyStore 包裹密钥 + GCM 加密落沙箱）；
   * - web/PWA：不存在安全区封装，本函数不落盘、不声称加密，返回 channel='web' 且 persisted=false，
   *   上层如需在 Web 保留密钥只能走普通沙箱明文存储，UI 必须明确标注风险。
   */
  async function secureSet(key, value) {
    const ss = plugin('SecureStore');
    if (ss && isNative) {
      try {
        await ss.set({ key, value: value == null ? '' : String(value) });
        return { channel: 'native', persisted: true };
      } catch { return { channel: 'none', persisted: false }; }
    }
    return { channel: 'web', persisted: false };
  }

  /** 读取安全区中的机密；Web 回落恒为 null，不回退到普通存储里的明文副本。 */
  async function secureGet(key) {
    const ss = plugin('SecureStore');
    if (ss && isNative) {
      try {
        const res = await ss.get({ key });
        // 解密失败 / 缺失字段 / 空串 / 非字符串都回落 null，不把脏值当密钥。
        const v = res && typeof res.value === 'string' ? res.value : null;
        return { channel: 'native', value: v || null };
      } catch { return { channel: 'native', value: null }; }
    }
    return { channel: 'web', value: null };
  }

  /** 清除安全区机密；Web 回落为空操作。 */
  async function secureRemove(key) {
    const ss = plugin('SecureStore');
    if (ss && isNative) {
      try { await ss.remove({ key }); return { channel: 'native' }; }
      catch { return { channel: 'native' }; } // 原生调用失败仍记 native 通道，不伪装成 Web 回落
    }
    return { channel: 'web' };
  }

  return {
    runtime,
    requestNotifyPermission,
    notify,
    listScheduled,
    cancelNotification,
    saveFile,
    share,
    secureSet,
    secureGet,
    secureRemove
  };
}

/** 默认实例：从浏览器全局解析。 */
const bridge = createBridge();

export const runtime = bridge.runtime;
export const requestNotifyPermission = bridge.requestNotifyPermission;
export const notify = bridge.notify;
export const listScheduled = bridge.listScheduled;
export const cancelNotification = bridge.cancelNotification;
export const saveFile = bridge.saveFile;
export const share = bridge.share;
export const secureSet = bridge.secureSet;
export const secureGet = bridge.secureGet;
export const secureRemove = bridge.secureRemove;
