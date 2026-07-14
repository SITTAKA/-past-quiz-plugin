'use strict';

const obsidian = require('obsidian');

const VIEW_TYPE_QUIZ = 'past-quiz-view';

const DEFAULT_SETTINGS = {
  tag: 'problem',
  autoLoadActive: true,
};

// ============================================================
// タグ検索: frontmatterとインライン両対応
// ============================================================
function findFilesByTag(app, tagName) {
  const target = String(tagName || '').replace(/^#/, '').trim().toLowerCase();
  if (!target) return [];
  const files = app.vault.getMarkdownFiles();
  return files.filter((file) => {
    const cache = app.metadataCache.getFileCache(file);
    if (!cache) return false;
    const fm = cache.frontmatter;
    if (fm) {
      const fmTags = fm.tags || fm.tag;
      if (fmTags) {
        const list = Array.isArray(fmTags) ? fmTags : String(fmTags).split(/[,\s]+/);
        if (list.some((t) => String(t).replace(/^#/, '').toLowerCase() === target)) return true;
      }
    }
    const inline = cache.tags;
    if (inline && inline.some((t) => String(t.tag || '').replace(/^#/, '').toLowerCase() === target)) return true;
    return false;
  });
}

// ============================================================
// パーサー
// ============================================================
function parseMarkdown(md) {
  const lines = md.split(/\r?\n/);
  const items = [];
  let currentTopic = '';
  let cur = null;
  let mode = null;

  const stripBold = (s) => String(s).replace(/\*\*/g, '').replace(/__/g, '').trim();

  const push = () => {
    if (cur && cur.question && cur.choices.length > 0) items.push(cur);
    cur = null;
    mode = null;
  };

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();

    if (/^##\s+/.test(trimmed) && !/^###/.test(trimmed) && !/^####/.test(trimmed)) {
      currentTopic = stripBold(trimmed.replace(/^##\s+/, ''));
      continue;
    }

    if (/^###\s+/.test(trimmed) && !/^####/.test(trimmed)) {
      push();
      const qText = stripBold(trimmed.replace(/^###\s+/, ''));
      if (/設問文をそのまま転記/.test(qText)) { cur = null; mode = null; continue; }
      cur = { topic: currentTopic, question: qText, choices: [], answerIdx: -1, answerIdxs: [], answerText: '', note: '' };
      mode = 'choices';
      continue;
    }

    if (!cur) continue;

    if (/^#####\s+/.test(trimmed) && /答え/.test(trimmed)) { mode = 'answer'; continue; }

    if (/^>\s*\[!note\]/i.test(trimmed)) {
      mode = 'note';
      const rest = trimmed.replace(/^>\s*\[!note\][^\n]*/i, '').trim();
      if (rest) cur.note += rest + '\n';
      continue;
    }
    if (mode === 'note') {
      if (/^>/.test(trimmed)) { cur.note += trimmed.replace(/^>\s?/, '') + '\n'; continue; }
      mode = 'afterAnswer';
    }

    if (mode === 'choices') {
      const ch = trimmed.match(/^(\d+)[\.\)]\s+(.+)$/);
      if (ch) { cur.choices.push({ num: parseInt(ch[1], 10), text: stripBold(ch[2]) }); continue; }
    }

    if (mode === 'answer' || mode === 'answerCollect') {
      let inner = trimmed.replace(/^\*\*/, '').replace(/\*\*$/, '').trim();
      let nums = [];
      let restText = '';
      const listMatch = inner.match(/^([\d\s,、・]+(?:(?:と|および|and)[\d\s,、・]+)*)(?:[\.\)、][\s　]*)?(.*)$/);
      if (listMatch) {
        const foundNums = [...listMatch[1].matchAll(/\d+/g)].map((m) => parseInt(m[0], 10));
        if (foundNums.length >= 1) { nums = foundNums; restText = (listMatch[2] || '').trim(); }
      }
      if (nums.length > 0) {
        nums.forEach((n) => { if (!cur.answerIdxs.includes(n)) cur.answerIdxs.push(n); });
        cur.answerIdx = cur.answerIdxs[0];
        const cleaned = stripBold(restText);
        if (cleaned) cur.answerText = cur.answerText ? cur.answerText + ' / ' + cleaned : cleaned;
        else if (!cur.answerText) {
          const texts = nums.map((n) => cur.choices.find((c) => c.num === n)).filter(Boolean).map((c) => c.text);
          if (texts.length) cur.answerText = texts.join(' / ');
        }
        mode = 'answerCollect';
        continue;
      }
    }
  }
  push();

  return items.filter((q) => {
    const isTemplate = q.choices.every((c) => /^選択肢\d+$/.test(c.text));
    return !isTemplate && q.answerIdxs.length > 0;
  });
}

function shuffleArray(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// ============================================================
// クイズビュー
// ============================================================
class QuizView extends obsidian.ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.questions = [];
    this.currentIdx = -1;
    this.recentIds = [];
    this.seenSet = new Set();
    this.correctSet = new Set();
    this.wrongSet = new Set();
    this.orderCursor = 0;
    this.currentFile = null;
    this.modeFilter = 'random';
    this.shuffleChoices = 'original';
    this.topicFilter = '';
  }

  getViewType() { return VIEW_TYPE_QUIZ; }
  getDisplayText() { return '過去問クイズ'; }
  getIcon() { return 'graduation-cap'; }

  async onOpen() {
    this.renderShell();
    if (this.plugin.settings.autoLoadActive) {
      const file = this.app.workspace.getActiveFile();
      if (file && file.extension === 'md') { await this.loadFile(file); return; }
    }
    const tag = this.plugin.settings.tag;
    this.renderEmpty(`「タグで探す」ボタンから #${tag} のファイルを選ぶか、mdを開いて「現在のファイルで読込」してください`);
  }

  async onClose() {}

  _resetState() {
    this.seenSet = new Set();
    this.correctSet = new Set();
    this.wrongSet = new Set();
    this.recentIds = [];
    this.orderCursor = 0;
    this.currentIdx = -1;
  }

  async loadFile(file) {
    this.currentFile = file;
    try {
      const text = await this.app.vault.read(file);
      this.questions = parseMarkdown(text);
    } catch (e) {
      this.questions = [];
      new obsidian.Notice('ファイルの読み込みに失敗しました: ' + e.message);
    }
    this._resetState();
    this.renderShell();
    if (this.questions.length === 0) { this.renderEmpty('この形式に一致する設問が見つかりません'); return; }
    this.currentIdx = this.pickNext();
    this.renderQuestion();
  }

  async loadFiles(files, sourceLabel) {
    if (!files || files.length === 0) { new obsidian.Notice('対象ファイルがありません'); return; }
    const all = [];
    for (const f of files) {
      try {
        const text = await this.app.vault.read(f);
        const qs = parseMarkdown(text);
        qs.forEach((q) => { q._source = f.basename; all.push(q); });
      } catch (e) { console.error('read failed:', f.path, e); }
    }
    this.currentFile = { basename: sourceLabel || `${files.length}ファイル結合` };
    this.questions = all;
    this._resetState();
    this.renderShell();
    if (this.questions.length === 0) {
      this.renderEmpty('設問が見つかりません');
      new obsidian.Notice('設問が見つかりませんでした');
      return;
    }
    this.currentIdx = this.pickNext();
    this.renderQuestion();
    new obsidian.Notice(`${files.length}ファイル/${this.questions.length}問読み込みました`);
  }

  openTagPicker() {
    const tag = this.plugin.settings.tag;
    const files = findFilesByTag(this.app, tag);
    if (files.length === 0) { new obsidian.Notice(`タグ「#${tag}」を持つファイルが見つかりません`); return; }
    new TagFilePickerModal(this.app, this.plugin, files, async (choice) => {
      if (choice.type === 'combine') await this.loadFiles(files, `#${tag} 全${files.length}件結合`);
      else if (choice.type === 'file') { await this.loadFile(choice.file); new obsidian.Notice(`${this.questions.length}問読み込みました`); }
    }).open();
  }

  getFilteredPool() {
    return this.questions.map((q, i) => ({ q, i }))
      .filter(({ q }) => !this.topicFilter || q.topic === this.topicFilter)
      .map(({ i }) => i);
  }

  pickNext() {
    if (this.questions.length === 0) return -1;
    const pool = this.getFilteredPool();
    if (pool.length === 0) return -1;
    const mode = this.modeFilter;
    if (mode === 'order') { const idx = pool[this.orderCursor % pool.length]; this.orderCursor++; return idx; }
    if (mode === 'unanswered') { const u = pool.filter((i) => !this.seenSet.has(i)); return u.length === 0 ? -1 : u[Math.floor(Math.random() * u.length)]; }
    if (mode === 'wrong') { const w = pool.filter((i) => this.wrongSet.has(i)); return w.length === 0 ? -1 : w[Math.floor(Math.random() * w.length)]; }
    if (mode === 'pure') return pool[Math.floor(Math.random() * pool.length)];
    const unseen = pool.filter((i) => !this.seenSet.has(i));
    const base = unseen.length > 0 ? unseen : pool;
    const avoid = new Set(this.recentIds);
    const filtered = base.filter((i) => !avoid.has(i));
    const arr = filtered.length ? filtered : base;
    const idx = arr[Math.floor(Math.random() * arr.length)];
    this.recentIds.push(idx);
    if (this.recentIds.length > Math.min(5, Math.floor(pool.length / 2))) this.recentIds.shift();
    return idx;
  }

  renderShell() {
    const c = this.containerEl.children[1];
    c.empty();
    c.addClass('past-quiz-view');

    const card = c.createDiv({ cls: 'pq-card' });
    const fileName = this.currentFile ? this.currentFile.basename : '(未読込)';
    card.createEl('h1', { text: `過去問クイズ — ${fileName}` });

    const controls = card.createDiv({ cls: 'pq-controls' });
    this.btnPickTag = this._btn(controls, `タグで探す(#${this.plugin.settings.tag})`, () => this.openTagPicker());
    this.btnReload = this._btn(controls, '現在のファイルで読込', () => this.reloadActiveFile(), true);
    this.btnNext = this._btn(controls, '次の問題', () => this.next());
    this.btnReveal = this._btn(controls, '答えを表示', () => { const b = this.contentEl.querySelector('.pq-answer'); if (b) b.addClass('pq-show'); }, true);
    this.btnReset = this._btn(controls, '統計リセット', () => this.resetStats(), true);

    const filterRow = card.createDiv({ cls: 'pq-filter-row' });
    const topicLabel = filterRow.createEl('label', { text: 'トピック:' });
    this.topicSel = topicLabel.createEl('select', { cls: 'pq-select' });
    this._populateTopics();
    this.topicSel.value = this.topicFilter || '';
    this.topicSel.addEventListener('change', () => { this.topicFilter = this.topicSel.value; this.updateStats(); });

    const modeLabel = filterRow.createEl('label', { text: '出題:' });
    this.modeSel = modeLabel.createEl('select', { cls: 'pq-select' });
    [['random','ランダム(未出題優先)'],['pure','純ランダム'],['unanswered','未回答のみ'],['wrong','誤答のみ復習'],['order','順番通り']].forEach(([v,t]) => { const o = this.modeSel.createEl('option',{text:t}); o.value = v; });
    this.modeSel.value = this.modeFilter;
    this.modeSel.addEventListener('change', () => { this.modeFilter = this.modeSel.value; this.updateStats(); });

    const shufLabel = filterRow.createEl('label', { text: '選択肢:' });
    this.shufSel = shufLabel.createEl('select', { cls: 'pq-select' });
    [['original','元の順序'],['shuffle','ランダム']].forEach(([v,t]) => { const o = this.shufSel.createEl('option',{text:t}); o.value = v; });
    this.shufSel.value = this.shuffleChoices;
    this.shufSel.addEventListener('change', () => { this.shuffleChoices = this.shufSel.value; });

    const stats = card.createDiv({ cls: 'pq-stats' });
    stats.innerHTML = `<span>進捗: <b class="pq-stat-seen">0</b> / <b class="pq-stat-total">0</b></span><span class="pq-correct-stat">正答: <b class="pq-stat-correct">0</b></span><span class="pq-wrong-stat">誤答: <b class="pq-stat-wrong">0</b></span><span>正答率: <b class="pq-stat-rate">-</b></span>`;
    const bar = card.createDiv({ cls: 'pq-progress' });
    this.progressFill = bar.createDiv({ cls: 'pq-progress-fill' });

    this.quizArea = c.createDiv({ cls: 'pq-card pq-quiz-area' });
    this.updateStats();
    this._syncButtons();
  }

  _btn(parent, label, onClick, secondary) {
    const b = parent.createEl('button', { text: label, cls: 'pq-btn' + (secondary ? ' pq-secondary' : '') });
    b.addEventListener('click', onClick);
    return b;
  }

  _populateTopics() {
    if (!this.topicSel) return;
    this.topicSel.empty();
    const opt = this.topicSel.createEl('option', { text: 'すべて' }); opt.value = '';
    const topics = [...new Set(this.questions.map((q) => q.topic).filter(Boolean))];
    topics.forEach((t) => { const o = this.topicSel.createEl('option', { text: t }); o.value = t; });
  }

  _syncButtons() {
    const has = this.questions.length > 0;
    if (this.btnNext) this.btnNext.disabled = !has;
    if (this.btnReset) this.btnReset.disabled = !has;
  }

  renderEmpty(msg) {
    if (!this.quizArea) return;
    this.quizArea.empty();
    this.quizArea.createDiv({ cls: 'pq-empty', text: msg });
    if (this.btnReveal) this.btnReveal.disabled = true;
  }
}

// renderQuestion, updateStats, next, resetStats, reloadActiveFile を追加
QuizView.prototype.renderQuestion = function () {
  const idx = this.currentIdx;
  const q = this.questions[idx];
  if (!q) return;
  this.seenSet.add(idx);
  const isMulti = q.answerIdxs.length > 1;
  this.quizArea.empty();

  const topicText = [q._source, q.topic].filter(Boolean).join(' / ');
  if (topicText) this.quizArea.createDiv({ cls: 'pq-topic', text: topicText });

  const qDiv = this.quizArea.createDiv({ cls: 'pq-question' });
  qDiv.setText(`Q${idx + 1}. ${q.question}`);
  if (isMulti) qDiv.createSpan({ cls: 'pq-multi-badge', text: `複数選択(${q.answerIdxs.length}つ)` });
  const metaParts = [];
  if (this.correctSet.has(idx)) metaParts.push('◯正答済');
  if (this.wrongSet.has(idx)) metaParts.push('×誤答済');
  if (metaParts.length) qDiv.createSpan({ cls: 'pq-qmeta', text: metaParts.join(' / ') });

  const displayChoices = this.shuffleChoices === 'shuffle' ? shuffleArray(q.choices) : q.choices;
  const ul = this.quizArea.createEl('ul', { cls: 'pq-choices' });
  displayChoices.forEach((c, pos) => {
    const li = ul.createEl('li', { text: `${pos + 1}. ${c.text}` });
    li.setAttr('data-num', String(c.num));
  });

  let submitBtn = null;
  if (isMulti) {
    const row = this.quizArea.createDiv({ cls: 'pq-submit-row' });
    submitBtn = row.createEl('button', { text: '回答する', cls: 'pq-btn' });
    row.createSpan({ cls: 'pq-hint', text: `正解を${q.answerIdxs.length}つ選んで「回答する」` });
  }

  const answerBox = this.quizArea.createDiv({ cls: 'pq-answer' });
  const label = answerBox.createDiv({ cls: 'pq-label' });
  const isShuffled = this.shuffleChoices === 'shuffle';
  const labelLines = q.answerIdxs.map((ansNum) => {
    const pos = displayChoices.findIndex((c) => c.num === ansNum) + 1;
    const ch = q.choices.find((c) => c.num === ansNum);
    const text = ch ? ch.text : '';
    return isShuffled ? `表示${pos}番目「${text}」(元${ansNum})` : `${ansNum}. ${text}`;
  });
  if (isMulti) {
    label.setText(`正解(${q.answerIdxs.length}つ):`);
    labelLines.forEach((l) => { const d = answerBox.createDiv(); d.setText('・ ' + l); });
  } else {
    label.setText(`正解: ${labelLines[0]}`);
  }
  if (q.note) {
    const noteDiv = answerBox.createDiv({ cls: 'pq-note' });
    noteDiv.setText(q.note.trim());
  }

  let answered = false;
  const selected = new Set();
  const answerSet = new Set(q.answerIdxs);
  const finalize = (userSet) => {
    if (answered) return;
    answered = true;
    ul.querySelectorAll('li').forEach((x) => {
      x.classList.remove('pq-selected');
      x.classList.add('pq-disabled');
      const n = parseInt(x.getAttr('data-num') || '0', 10);
      const isAns = answerSet.has(n);
      const isPicked = userSet.has(n);
      if (isAns && isPicked) x.classList.add('pq-correct');
      else if (!isAns && isPicked) x.classList.add('pq-wrong');
      else if (isAns && !isPicked) x.classList.add('pq-missed');
    });
    const isCorrect = userSet.size === answerSet.size && [...answerSet].every((n) => userSet.has(n));
    if (isCorrect) { this.correctSet.add(idx); this.wrongSet.delete(idx); }
    else { this.wrongSet.add(idx); this.correctSet.delete(idx); }
    answerBox.addClass('pq-show');
    if (submitBtn) submitBtn.disabled = true;
    this.updateStats();
  };
  ul.querySelectorAll('li').forEach((li) => {
    li.addEventListener('click', () => {
      if (answered) return;
      const num = parseInt(li.getAttr('data-num') || '0', 10);
      if (isMulti) {
        if (selected.has(num)) { selected.delete(num); li.classList.remove('pq-selected'); }
        else { selected.add(num); li.classList.add('pq-selected'); }
      } else finalize(new Set([num]));
    });
  });
  if (submitBtn) {
    submitBtn.addEventListener('click', () => {
      if (selected.size === 0) { new obsidian.Notice('選択肢を1つ以上選んでください'); return; }
      finalize(selected);
    });
  }
  if (this.btnReveal) this.btnReveal.disabled = false;
  this.updateStats();
};

QuizView.prototype.updateStats = function () {
  const c = this.contentEl;
  if (!c) return;
  const pool = this.getFilteredPool();
  const total = pool.length;
  const seen = pool.filter((i) => this.seenSet.has(i)).length;
  const correct = pool.filter((i) => this.correctSet.has(i)).length;
  const wrong = pool.filter((i) => this.wrongSet.has(i)).length;
  const answered = correct + wrong;
  const set = (sel, v) => { const el = c.querySelector(sel); if (el) el.setText(String(v)); };
  set('.pq-stat-seen', seen);
  set('.pq-stat-total', total);
  set('.pq-stat-correct', correct);
  set('.pq-stat-wrong', wrong);
  set('.pq-stat-rate', answered > 0 ? Math.round((correct / answered) * 100) + '%' : '-');
  if (this.progressFill) this.progressFill.style.width = total > 0 ? (seen / total * 100) + '%' : '0%';
};

QuizView.prototype.next = function () {
  const idx = this.pickNext();
  if (idx < 0) { this.renderEmpty('条件に合う問題がありません(フィルタ/モードを見直してください)'); return; }
  this.currentIdx = idx;
  this.renderQuestion();
};

QuizView.prototype.resetStats = function () {
  this._resetState();
  this.updateStats();
  new obsidian.Notice('統計をリセットしました');
};

QuizView.prototype.reloadActiveFile = async function () {
  const file = this.app.workspace.getActiveFile();
  if (!file || file.extension !== 'md') { new obsidian.Notice('mdファイルをアクティブにしてから実行してください'); return; }
  await this.loadFile(file);
  new obsidian.Notice(`${this.questions.length}問読み込みました`);
};

// ============================================================
// タグ絞込ファイルピッカー
// ============================================================
class TagFilePickerModal extends obsidian.FuzzySuggestModal {
  constructor(app, plugin, files, onChoose) {
    super(app);
    this.plugin = plugin;
    this.files = files;
    this.onChoose = onChoose;
    this.setPlaceholder(`#${plugin.settings.tag} のファイルから選択(先頭の項目で全ファイルを結合出題)`);
  }
  getItems() { return [{ type: 'combine' }, ...this.files.map((f) => ({ type: 'file', file: f }))]; }
  getItemText(item) { return item.type === 'combine' ? `【全${this.files.length}ファイルを結合して出題】` : item.file.path; }
  onChooseItem(item) { this.onChoose(item); }
}

// ============================================================
// 設定タブ
// ============================================================
class PastQuizSettingTab extends obsidian.PluginSettingTab {
  constructor(app, plugin) { super(app, plugin); this.plugin = plugin; }
  display() {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.createEl('h2', { text: '過去問ランダム出題 設定' });

    new obsidian.Setting(containerEl)
      .setName('検索対象タグ')
      .setDesc('このタグを持つノートを出題ソース候補として表示します(#不要、後から自由に変更可)。frontmatter/インラインの両方を認識します。')
      .addText((text) => text
        .setPlaceholder('problem')
        .setValue(this.plugin.settings.tag)
        .onChange(async (v) => {
          this.plugin.settings.tag = (v || '').trim().replace(/^#/, '') || 'problem';
          await this.plugin.saveSettings();
        })
      );

    new obsidian.Setting(containerEl)
      .setName('ビュー起動時に現在のノートを自動読込')
      .setDesc('オフにすると、起動時は空の状態で開き、手動でタグ選択またはファイル読込を待ちます。')
      .addToggle((tg) => tg
        .setValue(this.plugin.settings.autoLoadActive)
        .onChange(async (v) => { this.plugin.settings.autoLoadActive = v; await this.plugin.saveSettings(); })
      );

    const preview = containerEl.createDiv({ cls: 'pq-tag-preview' });
    preview.createEl('h3', { text: `現在マッチするファイル一覧(#${this.plugin.settings.tag})` });
    const files = findFilesByTag(this.app, this.plugin.settings.tag);
    if (files.length === 0) preview.createEl('p', { text: '該当ファイルなし' });
    else { const list = preview.createEl('ul'); files.forEach((f) => list.createEl('li', { text: f.path })); }
  }
}

// ============================================================
// プラグイン本体
// ============================================================
module.exports = class PastQuizPlugin extends obsidian.Plugin {
  async onload() {
    await this.loadSettings();
    this.addSettingTab(new PastQuizSettingTab(this.app, this));
    this.registerView(VIEW_TYPE_QUIZ, (leaf) => new QuizView(leaf, this));

    this.addRibbonIcon('graduation-cap', '過去問ランダム出題', () => this.activateView());

    this.addCommand({ id: 'open-past-quiz', name: '過去問クイズを開く', callback: () => this.activateView() });

    this.addCommand({
      id: 'reload-past-quiz',
      name: '現在のファイルで再読込',
      callback: async () => { await this.activateView(); const v = this._getView(); if (v) await v.reloadActiveFile(); },
    });

    this.addCommand({
      id: 'pick-past-quiz-by-tag',
      name: 'タグでファイルを探して出題',
      callback: async () => { await this.activateView(); const v = this._getView(); if (v) v.openTagPicker(); },
    });

    this.addCommand({
      id: 'combine-past-quiz-by-tag',
      name: 'タグ付きファイルを全て結合して出題',
      callback: async () => {
        await this.activateView();
        const v = this._getView();
        if (!v) return;
        const tag = this.settings.tag;
        const files = findFilesByTag(this.app, tag);
        if (files.length === 0) { new obsidian.Notice(`タグ「#${tag}」を持つファイルが見つかりません`); return; }
        await v.loadFiles(files, `#${tag} 全${files.length}件結合`);
      },
    });
  }

  _getView() { const l = this.app.workspace.getLeavesOfType(VIEW_TYPE_QUIZ); return l.length > 0 ? l[0].view : null; }

  async loadSettings() { this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData()); }

  async saveSettings() {
    await this.saveData(this.settings);
    const v = this._getView();
    if (v && v.btnPickTag) v.btnPickTag.setText(`タグで探す(#${this.settings.tag})`);
  }

  async activateView() {
    const { workspace } = this.app;
    let leaf = workspace.getLeavesOfType(VIEW_TYPE_QUIZ)[0];
    if (!leaf) {
      if (obsidian.Platform && obsidian.Platform.isMobile) leaf = workspace.getLeaf(true);
      else leaf = workspace.getRightLeaf(false) || workspace.getLeaf(true);
      await leaf.setViewState({ type: VIEW_TYPE_QUIZ, active: true });
    }
    workspace.revealLeaf(leaf);
  }

  onunload() {}
};
