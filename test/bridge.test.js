import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBridge } from '../web/js/core/bridge.js';

/** 构造可记录调用的假插件集合。 */
function fakePlugins() {
  return {
    LocalNotifications: {
      scheduleCalls: [], cancelCalls: [],
      async schedule({ notifications }) { this.scheduleCalls.push(notifications); },
      async cancel({ ids }) { this.cancelCalls.push(ids); },
      async requestPermission() { return { granted: true }; }
    },
    Filesystem: {
      writeCalls: [],
      async writeFile(opts) { this.writeCalls.push(opts); return { uri: 'file:///docs/zhixu.json' }; }
    },
    Share: {
      shareCalls: [],
      async share(payload) { this.shareCalls.push(payload); }
    },
    SecureStore: {
      setCalls: [], getCalls: [], removeCalls: [],
      async set(opts) { this.setCalls.push(opts); },
      async get(opts) { this.getCalls.push(opts); return { value: 'secret-123' }; },
      async remove(opts) { this.removeCalls.push(opts); }
    }
  };
}

function nativeCap(plugins) {
  return {
    isNativePlatform: () => true,
    getPlatform: () => 'android',
    Plugins: plugins
  };
}

class FakeNotification {
  static permission = 'granted';
  static calls = [];
  static async requestPermission() { return 'granted'; }
  constructor(title, opts) { FakeNotification.calls.push({ title, opts }); }
}

function fakeWebDoc() {
  const el = { href: '', download: '', click() { this.clicked = true; }, remove() {} };
  return { body: { appendChild() {} }, createElement: () => ({ ...el }) };
}

test('native 通道：运行时识别原生平台，通知/取消/落盘/分享走插件', async () => {
  const plugins = fakePlugins();
  const bridge = createBridge({ cap: nativeCap(plugins) });

  assert.equal(bridge.runtime.native, true);
  assert.equal(bridge.runtime.platform, 'android');
  assert.equal(bridge.runtime.hasPlugin('LocalNotifications'), true);

  const perm = await bridge.requestNotifyPermission();
  assert.equal(perm.channel, 'native');
  assert.equal(perm.permission, 'granted');

  const n = await bridge.notify({ id: 42, title: '提醒', scheduleAt: 1_700_000_000_000 });
  assert.equal(n.channel, 'native');
  assert.equal(plugins.LocalNotifications.scheduleCalls.length, 1);
  const scheduled = plugins.LocalNotifications.scheduleCalls[0][0];
  assert.equal(scheduled.id, 42);
  assert.equal(scheduled.title, '提醒');
  assert.ok(scheduled.schedule);

  const c = await bridge.cancelNotification(42);
  assert.equal(c.channel, 'native');
  assert.deepEqual(plugins.LocalNotifications.cancelCalls[0], [42]);

  const f = await bridge.saveFile({ name: 'a.json', content: '{}', mime: 'application/json' });
  assert.equal(f.channel, 'native');
  assert.equal(f.uri, 'file:///docs/zhixu.json');
  assert.equal(plugins.Filesystem.writeCalls[0].path, 'a.json');

  const s = await bridge.share({ title: '清单', text: 'x', fileUri: 'file:///docs/zhixu.json' });
  assert.equal(s.channel, 'native');
  assert.deepEqual(plugins.Share.shareCalls[0].files, ['file:///docs/zhixu.json']);
});

test('native 通道：机密经 SecureStore 安全区写入/读取/清除', async () => {
  const plugins = fakePlugins();
  const bridge = createBridge({ cap: nativeCap(plugins) });

  const set = await bridge.secureSet('zhixu.apiKey', 'secret-123');
  assert.equal(set.channel, 'native');
  assert.equal(set.persisted, true);
  assert.deepEqual(plugins.SecureStore.setCalls[0], { key: 'zhixu.apiKey', value: 'secret-123' });

  const get = await bridge.secureGet('zhixu.apiKey');
  assert.equal(get.channel, 'native');
  assert.equal(get.value, 'secret-123');

  const rm = await bridge.secureRemove('zhixu.apiKey');
  assert.equal(rm.channel, 'native');
  assert.deepEqual(plugins.SecureStore.removeCalls[0], { key: 'zhixu.apiKey' });
});

test('native 通道：SecureStore 插件抛错时回落 none 且 persisted=false，不把异常抛给上层', async () => {
  const plugins = {
    SecureStore: {
      async set() { throw new Error('keystore unavailable'); },
      async get() { throw new Error('keystore unavailable'); },
      async remove() { throw new Error('keystore unavailable'); }
    }
  };
  const bridge = createBridge({ cap: nativeCap(plugins) });
  const set = await bridge.secureSet('k', 'v');
  assert.equal(set.channel, 'none');
  assert.equal(set.persisted, false);
  const get = await bridge.secureGet('k');
  assert.equal(get.channel, 'native');
  assert.equal(get.value, null);
  const rm = await bridge.secureRemove('k');
  assert.equal(rm.channel, 'native');
});

test('web 通道：安全区不可用时不落盘、不伪称加密，读取恒为 null', async () => {
  const bridge = createBridge({ cap: null, Notification: FakeNotification, navigator: {} });
  const set = await bridge.secureSet('zhixu.apiKey', 'secret-123');
  assert.equal(set.channel, 'web');
  assert.equal(set.persisted, false);
  const get = await bridge.secureGet('zhixu.apiKey');
  assert.equal(get.channel, 'web');
  assert.equal(get.value, null);
  const rm = await bridge.secureRemove('zhixu.apiKey');
  assert.equal(rm.channel, 'web');
});

test('web 通道：无 Capacitor 时回落浏览器 Notification / navigator.share，不携带文件', async () => {
  FakeNotification.calls = [];
  const shareCalls = [];
  const bridge = createBridge({
    cap: null,
    Notification: FakeNotification,
    navigator: { share: async (payload) => shareCalls.push(payload) },
    document: fakeWebDoc(),
    Blob: class { constructor(parts, opts) { this.parts = parts; this.opts = opts; } },
    URL: { createObjectURL: () => 'blob:x', revokeObjectURL() {} }
  });

  assert.equal(bridge.runtime.native, false);
  assert.equal(bridge.runtime.platform, 'web');

  const perm = await bridge.requestNotifyPermission();
  assert.equal(perm.channel, 'web');
  assert.equal(perm.permission, 'granted');

  const n = await bridge.notify({ title: '网页提醒', body: '正文' });
  assert.equal(n.channel, 'web');
  assert.equal(FakeNotification.calls[0].title, '网页提醒');

  const f = await bridge.saveFile({ name: 'a.csv', content: 'a,b', mime: 'text/csv' });
  assert.equal(f.channel, 'web');
  assert.equal(f.uri, undefined);

  const s = await bridge.share({ title: '清单', text: 'x' });
  assert.equal(s.channel, 'web');
  assert.deepEqual(shareCalls[0], { title: '清单', text: 'x', url: undefined });
});

test('native 通道：插件侧 pending 通知可列取，缺失/抛错时回落空列表不向上抛', async () => {
  const plugins = fakePlugins();
  plugins.LocalNotifications.getPendingNotifications = async () => ({
    notifications: [{ id: 1 }, { id: 2 }, { id: 'x' }]
  });
  const bridge = createBridge({ cap: nativeCap(plugins) });
  const listed = await bridge.listScheduled();
  assert.equal(listed.channel, 'native');
  assert.deepEqual(listed.ids, [1, 2]);

  const broken = createBridge({ cap: nativeCap({ LocalNotifications: { async getPendingNotifications() { throw new Error('missing'); } } }) });
  const listed2 = await broken.listScheduled();
  assert.equal(listed2.channel, 'native');
  assert.deepEqual(listed2.ids, []);
  assert.equal(listed2.failed, true); // 读取异常标记：上层据此保留注册表现状，不按空清单对账
});

test('native 但插件缺失：通知/落盘/分享/对账全部回落，不伪称原生通道', async () => {
  const bridge = createBridge({
    cap: nativeCap({}), // isNativePlatform=true，但 Plugins 下无任何插件
    Notification: FakeNotification,
    navigator: {},
    document: fakeWebDoc(),
    Blob: class { constructor(parts, opts) { this.parts = parts; this.opts = opts; } },
    URL: { createObjectURL: () => 'blob:x', revokeObjectURL() {} }
  });
  assert.equal(bridge.runtime.native, true);
  assert.equal(bridge.runtime.hasPlugin('LocalNotifications'), false);

  const listed = await bridge.listScheduled();
  assert.equal(listed.channel, 'none'); // 原生壳内插件缺失：无原生调度可对账，标注 none
  assert.deepEqual(listed.ids, []);

  const n = await bridge.notify({ title: 'x' });
  assert.equal(n.channel, 'web'); // 插件缺失 → 浏览器 Notification 回落

  const f = await bridge.saveFile({ name: 'a.json', content: '{}', mime: 'application/json' });
  assert.equal(f.channel, 'web'); // 插件缺失 → Blob 下载回落

  const s = await bridge.share({ text: 'x' });
  assert.equal(s.channel, 'none'); // 插件缺失且无 navigator.share → none
});

test('native 插件方法抛错：通知/落盘/分享回落 Web，不把异常抛给上层', async () => {
  const plugins = {
    LocalNotifications: {
      async schedule() { throw new Error('schedule rejected'); },
      async cancel() { throw new Error('cancel rejected'); },
      async requestPermission() { throw new Error('perm rejected'); }
    },
    Filesystem: { async writeFile() { throw new Error('fs rejected'); } },
    Share: { async share() { throw new Error('share rejected'); } }
  };
  const bridge = createBridge({
    cap: nativeCap(plugins),
    Notification: FakeNotification,
    navigator: {},
    document: fakeWebDoc(),
    Blob: class { constructor() {} },
    URL: { createObjectURL: () => 'blob:x', revokeObjectURL() {} }
  });

  const n = await bridge.notify({ title: 'x' });
  assert.equal(n.channel, 'web');

  const f = await bridge.saveFile({ name: 'a.csv', content: 'a', mime: 'text/csv' });
  assert.equal(f.channel, 'web');

  const s = await bridge.share({ text: 'x' });
  assert.equal(s.channel, 'none');

  const c = await bridge.cancelNotification(7);
  assert.equal(c.channel, 'none'); // 原生插件抛错且无 Web 取消能力
});

test('SecureStore 解密失败：返回非字符串/空值/缺失字段时一律回落 null，不把脏值当密钥', async () => {
  const cases = [
    async () => ({ value: null }),
    async () => ({ value: 123 }),
    async () => ({ value: '' }),
    async () => ({}),
    async () => null
  ];
  for (const getImpl of cases) {
    const plugins = { SecureStore: { async set() {}, get: getImpl, async remove() {} } };
    const bridge = createBridge({ cap: nativeCap(plugins) });
    const get = await bridge.secureGet('k');
    assert.equal(get.channel, 'native');
    assert.equal(get.value, null);
  }
});

test('通知权限被拒绝：requestPermission 如实返回 denied，notify 不弹通知、通道 none', async () => {
  const plugins = {
    LocalNotifications: {
      async requestPermission() { return { granted: false }; },
      async schedule() { throw new Error('permission denied'); },
      async cancel() {}
    }
  };
  const prevPerm = FakeNotification.permission;
  FakeNotification.permission = 'denied';
  try {
    const bridge = createBridge({ cap: nativeCap(plugins), Notification: FakeNotification });
    const perm = await bridge.requestNotifyPermission();
    assert.equal(perm.channel, 'native');
    assert.equal(perm.permission, 'denied');

    const n = await bridge.notify({ title: 'x' });
    assert.equal(n.channel, 'none');
  } finally {
    FakeNotification.permission = prevPerm;
  }
});

test('none 通道：无插件、无 Notification、无 navigator.share 时如实返回 none，不抛错', async () => {
  const bridge = createBridge({ cap: null, Notification: undefined, navigator: {} });

  assert.equal(bridge.runtime.native, false);
  const perm = await bridge.requestNotifyPermission();
  assert.equal(perm.channel, 'none');
  assert.equal(perm.permission, 'unsupported');

  const n = await bridge.notify({ title: 'x' });
  assert.equal(n.channel, 'none');

  const s = await bridge.share({ text: 'x' });
  assert.equal(s.channel, 'none');

  const c = await bridge.cancelNotification(7);
  assert.equal(c.channel, 'web'); // 非原生环境：取消为空操作，通道标注 web 回落
});
