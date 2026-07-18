/**
 * storage.js — 本地存储工具
 * 管理 localStorage 的读写，提供默认值回退
 */
const Storage = {
  _prefix: 'deepseek_client_',

  get(key, defaultValue = null) {
    try {
      const raw = localStorage.getItem(this._prefix + key);
      if (raw === null) return defaultValue;
      return JSON.parse(raw);
    } catch {
      return defaultValue;
    }
  },

  set(key, value) {
    try {
      localStorage.setItem(this._prefix + key, JSON.stringify(value));
    } catch (e) {
      console.warn('localStorage 写入失败:', e);
    }
  },

  remove(key) {
    localStorage.removeItem(this._prefix + key);
  },

  // 便捷方法
  getString(key, def = '') { return this.get(key, def); },
  getNumber(key, def = 0) { return Number(this.get(key, def)); },
  getBool(key, def = false) { return Boolean(this.get(key, def)); },
};
