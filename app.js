/**
 * app.js — DeepSeek 客户端主逻辑
 * 会话管理 · 流式聊天 · Markdown 渲染 · 移动端适配
 */
const App = {
  // ---- 状态 ----
  state: {
    conversations: [],
    currentId: null,
    currentMessages: [],
    isStreaming: false,
    abortController: null,
  },

  // ---- 便捷 DOM 访问 ----
  $: (id) => document.getElementById(id),

  // ---- 初始化 ----
  init() {
    Settings.initPanel();
    Settings.syncToUI();
    this._bindEvents();
    this.loadConversations();
    this._updateTokenDisplay();
  },

  // ---- API 封装 ----
  get apiBase() { return Settings.get('apiBase'); },

  async api(path, options = {}) {
    const url = `${this.apiBase}${path}`;
    const res = await fetch(url, {
      headers: { 'Content-Type': 'application/json', ...options.headers },
      ...options,
    });
    if (!res.ok) {
      const err = await res.text();
      throw new Error(`API 错误 (${res.status}): ${err.slice(0, 300)}`);
    }
    return res;
  },

  async apiJSON(path, options = {}) {
    const res = await this.api(path, options);
    return res.json();
  },

  // ---- 会话列表 ----
  async loadConversations(search = '') {
    try {
      const data = await this.apiJSON(`/api/conversations?search=${encodeURIComponent(search)}`);
      this.state.conversations = data.conversations || [];
      this.renderConvList();
    } catch (e) {
      console.warn('加载会话列表失败:', e.message);
      this.state.conversations = [];
      this.renderConvList();
      if (!e.message.includes('Failed to fetch')) {
        this._showToast('无法连接后端服务，请确认 main.py 已启动');
      }
    }
  },

  renderConvList() {
    const list = this.$('conv-list');
    const convs = this.state.conversations;

    if (convs.length === 0) {
      list.innerHTML = `<div class="empty-state"><p>📭 暂无对话</p><p>点击「＋ 新对话」开始</p></div>`;
      return;
    }

    list.innerHTML = convs.map(c => {
      const active = c.id === this.state.currentId ? ' active' : '';
      const date = new Date(c.updated_at * 1000);
      const timeStr = this._formatTime(date);
      return `
        <div class="conv-item${active}" data-id="${c.id}">
          <span class="conv-title" title="${this._esc(c.title)}">${this._esc(c.title)}</span>
          <span class="conv-meta">${timeStr}</span>
          <button class="conv-delete" data-id="${c.id}" title="删除">✕</button>
        </div>`;
    }).join('');

    // 绑定点击事件
    list.querySelectorAll('.conv-item').forEach(el => {
      el.addEventListener('click', (e) => {
        if (e.target.classList.contains('conv-delete')) return;
        this.openConversation(el.dataset.id);
      });
    });
    list.querySelectorAll('.conv-delete').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this._confirmDelete(btn.dataset.id);
      });
    });
  },

  // ---- 打开/创建会话 ----
  async openConversation(id) {
    if (this.state.isStreaming) return;
    try {
      const conv = await this.apiJSON(`/api/conversations/${id}`);
      this.state.currentId = id;
      this.state.currentMessages = conv.messages || [];
      this._applyConvSettings(conv);
      this.renderMessages();
      this.renderConvList();
      this._updateTokenDisplay(conv.total_tokens);
      this.$('chat-title').textContent = conv.title || '对话';
      this.$('welcome-screen')?.remove();
      Settings.set('model', conv.model || 'deepseek-chat');
      Settings.syncToUI();
    } catch (e) {
      this._showToast('加载会话失败: ' + e.message);
    }
  },

  async createConversation() {
    if (this.state.isStreaming) return;
    try {
      const conv = await this.apiJSON('/api/conversations', {
        method: 'POST',
        body: JSON.stringify({ title: '新对话' }),
      });
      await this.loadConversations();
      this.openConversation(conv.id);
    } catch (e) {
      this._showToast('创建会话失败: ' + e.message);
    }
  },

  async deleteConversation(id) {
    try {
      await this.api(`/api/conversations/${id}`, { method: 'DELETE' });
      if (this.state.currentId === id) {
        this.state.currentId = null;
        this.state.currentMessages = [];
        this.renderMessages();
        this.$('chat-title').textContent = 'DeepSeek Client';
      }
      await this.loadConversations();
    } catch (e) {
      this._showToast('删除失败: ' + e.message);
    }
  },

  // ---- 消息渲染 ----
  renderMessages() {
    const container = this.$('chat-messages');
    const msgs = this.state.currentMessages;

    if (!msgs || msgs.length === 0) {
      container.innerHTML = `
        <div class="welcome-screen">
          <div class="welcome-logo">🧠</div>
          <h2>DeepSeek 科学客户端</h2>
          <p>支持思考模式 · 上下文管理 · Function Calling · 流式输出</p>
          <div class="quick-actions">
            <button class="quick-btn" data-prompt="解释一下深度学习的反向传播算法">📖 解释深度学习</button>
            <button class="quick-btn" data-prompt="用 Python 写一个快速排序算法">💻 写代码</button>
            <button class="quick-btn" data-prompt="帮我分析一下这段文字的情感倾向">🔍 分析文本</button>
            <button class="quick-btn" data-prompt="比较一下 REST 和 GraphQL 的优缺点">⚖️ 技术对比</button>
          </div>
        </div>`;
      this._bindQuickActions();
      return;
    }

    container.innerHTML = msgs
      .filter(m => m.role !== 'system')
      .map(m => this._renderMessage(m))
      .join('');

    this._scrollToBottom();
    this._highlightCode();
    this._bindCopyButtons();
  },

  _renderMessage(msg) {
    const isUser = msg.role === 'user';
    const avatar = isUser ? '👤' : '🤖';
    const roleClass = isUser ? 'user' : 'assistant';

    let contentHtml = '';

    // 思考过程
    if (msg.reasoning_content) {
      contentHtml += `
        <div class="reasoning-block">
          <div class="reasoning-toggle" onclick="this.nextElementSibling.classList.toggle('hidden')">
            💭 思考过程 ▾
          </div>
          <div>${this._esc(msg.reasoning_content)}</div>
        </div>`;
    }

    // 主内容 — 简单的 Markdown 渲染
    contentHtml += this._renderMarkdown(msg.content || '');

    return `
      <div class="message ${roleClass}">
        <div class="msg-avatar">${avatar}</div>
        <div class="msg-content">${contentHtml}</div>
      </div>`;
  },

  // ---- Markdown 渲染 (简易版) ----
  _renderMarkdown(text) {
    if (!text) return '';
    let html = this._esc(text);

    // 代码块 (``` ... ```)
    html = html.replace(/```(\w*)\n([\s\S]*?)```/g, (_, lang, code) => {
      const langLabel = lang || 'code';
      return `<pre><span class="code-lang">${langLabel}</span><button class="copy-btn" data-code="${this._escAttr(code)}">📋 复制</button><code>${this._esc(code)}</code></pre>`;
    });

    // 行内代码
    html = html.replace(/`([^`]+)`/g, '<code>$1</code>');

    // 标题
    html = html.replace(/^### (.+)$/gm, '<h3>$1</h3>');
    html = html.replace(/^## (.+)$/gm, '<h2>$1</h2>');
    html = html.replace(/^# (.+)$/gm, '<h1>$1</h1>');

    // 粗体 / 斜体
    html = html.replace(/\*\*\*(.+?)\*\*\*/g, '<strong><em>$1</em></strong>');
    html = html.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
    html = html.replace(/\*(.+?)\*/g, '<em>$1</em>');

    // 链接
    html = html.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');

    // 无序列表
    html = html.replace(/^[\-\*] (.+)$/gm, '<li>$1</li>');
    html = html.replace(/(<li>.*<\/li>\n?)+/g, '<ul>$&</ul>');

    // 有序列表
    html = html.replace(/^\d+\. (.+)$/gm, '<li>$1</li>');

    // 引用
    html = html.replace(/^&gt; (.+)$/gm, '<blockquote>$1</blockquote>');

    // 分割线
    html = html.replace(/^---$/gm, '<hr>');

    // 表格
    html = html.replace(/^\|(.+)\|$/gm, (match) => {
      const cells = match.split('|').filter(c => c.trim());
      const isHeader = /^[\-\s:]+$/.test(cells[0]?.trim() || '');
      if (isHeader) return '';
      const tag = match.includes('---') ? '' : (match.indexOf('|') === 0 ? 'td' : 'td');
      const row = cells.map(c => `<${tag}>${c.trim()}</${tag}>`).join('');
      return `<tr>${row}</tr>`;
    });

    // 换行
    html = html.replace(/\n\n/g, '</p><p>');
    html = html.replace(/\n/g, '<br>');
    html = '<p>' + html + '</p>';

    // 清理空标签
    html = html.replace(/<p>\s*<\/p>/g, '');
    html = html.replace(/<ul>\s*<ul>/g, '<ul>');
    html = html.replace(/<\/ul>\s*<\/ul>/g, '</ul>');

    return html;
  },

  // ---- 流式聊天 ----
  async sendMessage() {
    if (this.state.isStreaming) return;

    const input = this.$('msg-input');
    const message = input.value.trim();
    if (!message) return;

    // 如果没有当前会话，自动创建
    if (!this.state.currentId) {
      await this.createConversation();
      // 短暂延迟等待会话创建
      await new Promise(r => setTimeout(r, 100));
    }

    if (!this.state.currentId) {
      this._showToast('请先创建或选择一个对话');
      return;
    }

    // UI 状态
    this.state.isStreaming = true;
    this.state.abortController = new AbortController();
    input.value = '';
    input.style.height = 'auto';
    this.$('btn-send').classList.add('sending');
    this.$('btn-send').textContent = '■';
    this._updateInputTokens();

    // 移除欢迎屏幕
    this.$('welcome-screen')?.remove();

    // 添加用户消息到界面
    this._appendMessage('user', message);
    this._scrollToBottom();

    // 创建 AI 消息占位
    const aiMsgEl = this._appendStreamingMessage();
    let reasoningEl = null;
    let contentEl = aiMsgEl.querySelector('.streaming-content');

    const settings = Settings.load();

    try {
      const res = await fetch(`${this.apiBase}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          conversation_id: this.state.currentId,
          message,
          model: settings.model,
          temperature: settings.temperature,
          top_p: settings.topP,
          max_tokens: settings.maxTokens,
          thinking: settings.thinking,
          reasoning_effort: settings.reasoningEffort || 'high',
          system_prompt: settings.systemPrompt || undefined,
        }),
        signal: this.state.abortController.signal,
      });

      if (!res.ok) {
        const errText = await res.text();
        throw new Error(`API 错误 (${res.status}): ${errText.slice(0, 300)}`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let fullContent = '';
      let fullReasoning = '';
      let newConvId = null;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          if (!line.startsWith('data: ')) continue;
          const dataStr = line.slice(6);
          if (!dataStr.trim()) continue;

          try {
            const data = JSON.parse(dataStr);

            switch (data.type) {
              case 'meta':
                newConvId = data.conversation_id;
                if (data.model) {
                  this.$('model-select').value = data.model;
                }
                break;

              case 'reasoning':
                fullReasoning += data.content;
                if (!reasoningEl) {
                  reasoningEl = this._createReasoningBlock(aiMsgEl);
                }
                reasoningEl.querySelector('div:last-child').textContent += data.content;
                break;

              case 'content':
                fullContent += data.content;
                if (contentEl) {
                  contentEl.textContent += data.content;
                  // 简易 Markdown 实时渲染
                  contentEl.innerHTML = this._renderMarkdown(fullContent);
                  // 保持光标
                  if (this.state.isStreaming) {
                    contentEl.classList.add('streaming-cursor');
                  }
                }
                break;

              case 'tool_call':
                const toolInfo = document.createElement('div');
                toolInfo.className = 'reasoning-block';
                toolInfo.innerHTML = `🔧 调用工具: <strong>${data.name}</strong><br><small>${this._esc(data.arguments || '')}</small>`;
                aiMsgEl.querySelector('.msg-content').insertBefore(
                  toolInfo,
                  aiMsgEl.querySelector('.msg-content').firstChild
                );
                break;

              case 'error':
                contentEl.textContent = '❌ ' + data.content;
                break;

              case 'done':
                contentEl?.classList.remove('streaming-cursor');
                this._updateTokenDisplay(data.total_tokens);
                break;
            }
          } catch (e) {
            // 忽略 JSON 解析错误
          }
        }
        this._scrollToBottom();
      }

      // 流结束
      contentEl?.classList.remove('streaming-cursor');

      // 更新会话
      if (newConvId && newConvId !== this.state.currentId) {
        this.state.currentId = newConvId;
      }
      await this.loadConversations();
      this._highlightCode();
      this._bindCopyButtons();

    } catch (e) {
      if (e.name === 'AbortError') {
        contentEl.textContent += '\n\n⏹️ _已停止生成_';
      } else {
        contentEl.textContent = '❌ 请求失败: ' + e.message;
      }
      contentEl?.classList.remove('streaming-cursor');
    } finally {
      this.state.isStreaming = false;
      this.state.abortController = null;
      this.$('btn-send').classList.remove('sending');
      this.$('btn-send').textContent = '➤';
      this._updateTokenDisplay();
    }
  },

  stopStreaming() {
    if (this.state.abortController) {
      this.state.abortController.abort();
    }
  },

  _appendStreamingMessage() {
    const container = this.$('chat-messages');
    const div = document.createElement('div');
    div.className = 'message assistant';
    div.innerHTML = `
      <div class="msg-avatar">🤖</div>
      <div class="msg-content">
        <div class="streaming-content"></div>
      </div>`;
    container.appendChild(div);
    return div;
  },

  _createReasoningBlock(parentEl) {
    const block = document.createElement('div');
    block.className = 'reasoning-block';
    block.innerHTML = `
      <div class="reasoning-toggle" onclick="this.nextElementSibling.classList.toggle('hidden')">
        💭 思考过程 ▾
      </div>
      <div></div>`;
    const msgContent = parentEl.querySelector('.msg-content');
    const streamingContent = msgContent.querySelector('.streaming-content');
    msgContent.insertBefore(block, streamingContent);
    return block;
  },

  _appendMessage(role, content) {
    const container = this.$('chat-messages');
    const isUser = role === 'user';
    const div = document.createElement('div');
    div.className = `message ${role}`;
    div.innerHTML = `
      <div class="msg-avatar">${isUser ? '👤' : '🤖'}</div>
      <div class="msg-content">${this._renderMarkdown(content)}</div>`;
    container.appendChild(div);
    this._highlightCode();
    this._bindCopyButtons();
  },

  // ---- 辅助功能 ----
  async clearContext() {
    if (!this.state.currentId) return;
    if (!confirm('确定清空当前对话的上下文？此操作不可撤销。')) return;
    try {
      await this.api(`/api/conversations/${this.state.currentId}/clear`, { method: 'POST' });
      this.state.currentMessages = [];
      this.renderMessages();
      this._showToast('上下文已清空');
    } catch (e) {
      this._showToast('清空失败: ' + e.message);
    }
  },

  _updateTokenDisplay(tokens) {
    const el = this.$('token-usage');
    if (!el) return;
    if (tokens !== undefined) {
      const k = (tokens / 1000).toFixed(1);
      el.textContent = `📊 Token: ${k}k`;
    } else if (this.state.currentId) {
      // 从列表获取
      const conv = this.state.conversations.find(c => c.id === this.state.currentId);
      if (conv) {
        const k = (conv.total_tokens / 1000).toFixed(1);
        el.textContent = `📊 Token: ${k}k`;
      }
    } else {
      el.textContent = '📊 Token: --';
    }
  },

  _updateInputTokens() {
    const input = this.$('msg-input');
    const text = input.value;
    const tokens = Math.max(1, Math.round(text.length / 2.5));
    this.$('input-tokens').textContent = `~${tokens} tokens`;
  },

  _applyConvSettings(conv) {
    if (conv.model) Settings.set('model', conv.model);
    if (conv.temperature !== undefined) Settings.set('temperature', conv.temperature);
    if (conv.top_p !== undefined) Settings.set('topP', conv.top_p);
    if (conv.max_tokens !== undefined) Settings.set('maxTokens', conv.max_tokens);
    if (conv.thinking !== undefined) Settings.set('thinking', conv.thinking);
    if (conv.reasoning_effort !== undefined) Settings.set('reasoningEffort', conv.reasoning_effort);
    if (conv.system_prompt !== undefined) Settings.set('systemPrompt', conv.system_prompt);
    Settings.syncToUI();
  },

  _confirmDelete(id) {
    this._pendingDeleteId = id;
    this.$('confirm-text').textContent = '确定要删除此对话？所有消息将被永久删除。';
    this.$('confirm-modal').classList.remove('hidden');
    this.$('modal-overlay').classList.remove('hidden');
  },

  // ---- 工具方法 ----
  _esc(text) {
    if (!text) return '';
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
  },

  _escAttr(text) {
    return text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  },

  _formatTime(date) {
    const now = new Date();
    const diff = now - date;
    if (diff < 60000) return '刚刚';
    if (diff < 3600000) return `${Math.floor(diff / 60000)} 分钟前`;
    if (diff < 86400000) return `${Math.floor(diff / 3600000)} 小时前`;
    if (diff < 604800000) return `${Math.floor(diff / 86400000)} 天前`;
    return `${date.getMonth() + 1}/${date.getDate()}`;
  },

  _scrollToBottom() {
    const container = this.$('chat-messages');
    requestAnimationFrame(() => {
      container.scrollTop = container.scrollHeight;
    });
  },

  _highlightCode() {
    // 简单的代码高亮（由 CSS 处理，HTML 转义已做）
    // 可后续集成 highlight.js
  },

  _bindCopyButtons() {
    document.querySelectorAll('.copy-btn').forEach(btn => {
      if (btn.dataset.bound) return;
      btn.dataset.bound = '1';
      btn.addEventListener('click', () => {
        const code = btn.dataset.code;
        navigator.clipboard.writeText(code).then(() => {
          btn.textContent = '✅ 已复制';
          setTimeout(() => { btn.textContent = '📋 复制'; }, 2000);
        }).catch(() => {
          // fallback
          const ta = document.createElement('textarea');
          ta.value = code;
          document.body.appendChild(ta);
          ta.select();
          document.execCommand('copy');
          document.body.removeChild(ta);
          btn.textContent = '✅ 已复制';
          setTimeout(() => { btn.textContent = '📋 复制'; }, 2000);
        });
      });
    });
  },

  _bindQuickActions() {
    document.querySelectorAll('.quick-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const prompt = btn.dataset.prompt;
        if (prompt) {
          this.$('msg-input').value = prompt;
          this.sendMessage();
        }
      });
    });
  },

  _showToast(msg) {
    // 简易 toast
    let toast = document.querySelector('.toast');
    if (!toast) {
      toast = document.createElement('div');
      toast.className = 'toast';
      document.body.appendChild(toast);
    }
    toast.textContent = msg;
    toast.classList.add('show');
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => {
      toast.classList.remove('show');
    }, 3000);
  },

  // ---- 事件绑定 ----
  _bindEvents() {
    // 发送消息
    this.$('btn-send').addEventListener('click', () => {
      if (this.state.isStreaming) {
        this.stopStreaming();
      } else {
        this.sendMessage();
      }
    });

    // 回车发送, Shift+Enter 换行
    this.$('msg-input').addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        if (this.state.isStreaming) {
          this.stopStreaming();
        } else {
          this.sendMessage();
        }
      }
    });

    // 自动调整输入框高度
    this.$('msg-input').addEventListener('input', () => {
      const el = this.$('msg-input');
      el.style.height = 'auto';
      el.style.height = Math.min(el.scrollHeight, 200) + 'px';
      this._updateInputTokens();
    });

    // 新建对话
    this.$('btn-new-chat').addEventListener('click', () => this.createConversation());

    // 清空上下文
    this.$('btn-clear-context').addEventListener('click', () => this.clearContext());

    // 侧边栏切换
    this.$('btn-toggle-sidebar').addEventListener('click', () => {
      this.$('sidebar').classList.toggle('collapsed');
    });

    // 搜索
    let searchTimer;
    this.$('search-input').addEventListener('input', () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        this.loadConversations(this.$('search-input').value);
      }, 300);
    });

    // 确认弹窗
    this.$('btn-confirm-yes').addEventListener('click', () => {
      if (this._pendingDeleteId) {
        this.deleteConversation(this._pendingDeleteId);
        this._pendingDeleteId = null;
      }
      this.$('confirm-modal').classList.add('hidden');
      this.$('modal-overlay').classList.add('hidden');
    });
    this.$('btn-confirm-no').addEventListener('click', () => {
      this._pendingDeleteId = null;
      this.$('confirm-modal').classList.add('hidden');
      this.$('modal-overlay').classList.add('hidden');
    });
    this.$('modal-overlay').addEventListener('click', () => {
      this._pendingDeleteId = null;
      this.$('confirm-modal').classList.add('hidden');
      this.$('modal-overlay').classList.add('hidden');
    });

    // 快捷操作
    this._bindQuickActions();

    // 键盘快捷键: Ctrl+K 新建对话
    document.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'k') {
        e.preventDefault();
        this.createConversation();
      }
      // Esc 关闭设置面板
      if (e.key === 'Escape') {
        Settings._closePanel();
      }
    });
  },
};

// ---- 启动 ----
document.addEventListener('DOMContentLoaded', () => App.init());
