/**
 * settings.js — 设置管理
 * 读取/写入用户配置，同步 UI 控件
 */
const Settings = {
  defaults: {
    apiBase: 'http://localhost:8000',
    temperature: 1.0,
    topP: 1.0,
    maxTokens: 4096,
    thinking: false,
    reasoningEffort: 'high',
    toolsEnabled: false,
    systemPrompt: '',
    autoCleanTokens: 1000000,
    model: 'deepseek-v4-flash',
  },

  _cache: null,

  load() {
    if (this._cache) return this._cache;
    const saved = Storage.get('settings', {});
    this._cache = { ...this.defaults, ...saved };
    return this._cache;
  },

  save(partial) {
    const current = this.load();
    Object.assign(current, partial);
    Storage.set('settings', current);
    this._cache = current;
  },

  get(key) {
    return this.load()[key];
  },

  set(key, value) {
    this.save({ [key]: value });
  },

  /** 将设置同步到 UI 控件 */
  syncToUI() {
    const s = this.load();
    const $ = (id) => document.getElementById(id);
    const setVal = (id, val) => { const el = $(id); if (el) el.value = val; };
    const setCheck = (id, val) => { const el = $(id); if (el) el.checked = val; };

    setVal('set-temperature', s.temperature);
    setVal('val-temperature', s.temperature);
    setVal('set-top-p', s.topP);
    setVal('val-top-p', s.topP);
    setVal('set-max-tokens', s.maxTokens);
    setVal('val-max-tokens', s.maxTokens);
    setVal('set-reasoning-effort', s.reasoningEffort);
    setVal('set-system-prompt', s.systemPrompt);
    setVal('set-api-base', s.apiBase);
    setVal('set-auto-clean', s.autoCleanTokens);
    setVal('model-select', s.model);
    setCheck('opt-thinking', s.thinking);
    setCheck('opt-tools', s.toolsEnabled);
    setVal('opt-reasoning-effort', s.reasoningEffort);
  },

  /** 从 UI 控件读取设置 */
  readFromUI() {
    const $ = (id) => document.getElementById(id);
    return {
      temperature: parseFloat($('set-temperature').value),
      topP: parseFloat($('set-top-p').value),
      maxTokens: parseInt($('set-max-tokens').value),
      systemPrompt: $('set-system-prompt').value,
      apiBase: $('set-api-base').value.replace(/\/+$/, ''),
      autoCleanTokens: parseInt($('set-auto-clean').value),
      model: $('model-select').value,
      thinking: $('opt-thinking').checked,
      reasoningEffort: $('opt-reasoning-effort').value || $('set-reasoning-effort').value,
      toolsEnabled: $('opt-tools').checked,
    };
  },

  /** 初始化设置面板事件 */
  initPanel() {
    const $ = (id) => document.getElementById(id);

    // 滑块同步显示值
    const bindRange = (rangeId, labelId) => {
      const range = $(rangeId);
      const label = $(labelId);
      if (!range || !label) return;
      range.addEventListener('input', () => { label.textContent = range.value; });
    };
    bindRange('set-temperature', 'val-temperature');
    bindRange('set-top-p', 'val-top-p');
    bindRange('set-max-tokens', 'val-max-tokens');

    // 思考模式 & 推理强度联动
    $('opt-thinking').addEventListener('change', () => {
      const thinking = $('opt-thinking').checked;
      $('opt-reasoning-effort').style.display = thinking ? '' : 'none';
      // V4: 不再切换模型，thinking 是独立参数
    });

    // 推理强度同步
    $('opt-reasoning-effort').addEventListener('change', () => {
      $('set-reasoning-effort').value = $('opt-reasoning-effort').value;
    });
    $('set-reasoning-effort').addEventListener('change', () => {
      $('opt-reasoning-effort').value = $('set-reasoning-effort').value;
    });

    // 保存按钮
    $('btn-save-settings').addEventListener('click', () => {
      const values = this.readFromUI();
      this.save(values);
      this.syncToUI();
      this._closePanel();
    });

    // 开关面板
    $('btn-settings-toggle').addEventListener('click', () => this._openPanel());
    $('btn-close-settings').addEventListener('click', () => this._closePanel());
    $('settings-overlay').addEventListener('click', () => this._closePanel());
  },

  _openPanel() {
    this.syncToUI();
    document.getElementById('settings-panel').classList.remove('hidden');
    document.getElementById('settings-overlay').classList.remove('hidden');
  },

  _closePanel() {
    document.getElementById('settings-panel').classList.add('hidden');
    document.getElementById('settings-overlay').classList.add('hidden');
  },
};
