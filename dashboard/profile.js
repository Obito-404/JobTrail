(() => {
  'use strict';

  const clone = data => JSON.parse(JSON.stringify(data));
  const different = (a, b) => JSON.stringify(a) !== JSON.stringify(b);
  const emptyResume = () => ({ id: null, label: '', content: '', facts: [] });
  const date = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', dateStyle: 'medium' });
  const versionDate = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', dateStyle: 'short', timeStyle: 'medium' });
  const degrees = { any: '不限', middle_school: '初中及以下', high_school: '高中及以下', associate: '大专及以下',
    bachelor: '本科及以下', master: '硕士及以下', doctorate: '博士及以下' };
  const companyModes = { prefer: '优先推荐', avoid: '降低推荐', blocked: '不再推荐' };
  const titles = { resume: '简历', locations: '工作地点', roles: '岗位方向', monthlyMinCny: '薪酬下限', monthlyMaxCny: '薪酬上限',
    schedule: '作息偏好', doubleWeekend: '作息偏好', platforms: '求职平台', educationMax: '学历门槛', companySize: '公司人数',
    required: '必须条件', preferred: '优先条件', maxDistanceKm: '最大距离', preferredDistanceKm: '优先距离',
    unknownDistance: '未知距离', preferredAreas: '优先区域', excludedAreas: '排除区域', companies: '公司推荐偏好',
    followupDays: '跟进间隔', maxFollowups: '跟进次数', greeting:'招呼文案' };
  const headings = /^(?:个人信息|基本信息|个人简介|自我介绍|自我评价|个人优势|求职意向|工作经历|工作履历|工作经验|项目经历|项目经验|项目成果|专业技能|职业技能|技能特长|技术栈|教育经历|教育背景|资格证书|荣誉奖项|语言能力|培训经历|补充信息|其他信息)$/;
  const parseTags = text => text.split(/[,，、;；\n]/).map(s => s.trim()).filter(Boolean);
  const listFields = ['locations','roles','preferredAreas','excludedAreas'];
  const fields = ['label','content','facts'];

  async function request(data, path = '') {
    const headers = { 'X-JobTrail-Profile': '1' };
    const options = { headers, cache: 'no-store' };
    if (data) {
      headers['Content-Type'] = 'application/json';
      options.method = 'POST';
      options.body = JSON.stringify(data);
    }
    const response = await fetch('./api/profile' + path, options);
    if (response.ok && path.includes('/attachment?')) return response.blob();
    const payload = await response.json();
    if (!response.ok) {
      const error = new Error(payload.error || '无法读取本地档案。');
      error.conflicts = payload.conflicts;
      throw error;
    }
    return payload;
  }

  function download(blob, name) {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  }

  const TagField = {
    props: ['label', 'items', 'pending', 'placeholder'],
    emits: ['type','commit','remove'],
    template: `
      <div class="tag-field">
        <label><span>{{ label }}</span>
          <span class="tag-entry">
            <span v-for="(item,i) in items" :key="item" class="profile-tag">{{ item }}
              <button type="button" :aria-label="'移除' + item" @click.prevent="$emit('remove',i)">×</button>
            </span>
            <input :value="pending" :placeholder="placeholder" :aria-label="label" autocomplete="off"
              @input="$emit('type',$event.target.value)" @blur="$emit('commit')"
              @keydown.enter.prevent="!$event.isComposing && $emit('commit')">
          </span>
        </label>
      </div>`,
  };

  window.JobTrailProfile = {
    components: { 'tag-field': TagField },
    props: { active: Boolean, connected: Boolean, platforms: Object, initialPane: String, jobs: Array,
      busy: Boolean, listingNotice: String },
    emits: ['saved', 'draft', 'map', 'change'],
    data() {
      return {
        source: null, resume: emptyResume(), prefs: {}, pending: {}, salaryMode: 'unset',
        sizeMode: 'unset', sizeMin: '', sizeMax: '', editing: false, focusPane: this.initialPane || 'resume',
        loading: false, saving: false, extracting: false, pdfDraft: null, error: '', notice: '', conflicts: [],
        preview: null, previewError: '', previewTimer: null, previewSeq: 0, previewing: false,
        historyId: '', historical: null, historyError: '', historySeq: 0,
        degrees, companyModes, titles,
      };
    },
    computed: {
      resumeChanged() {
        if (!this.source) return false;
        const original = this.source.resume || emptyResume();
        return fields.some(k => different(this.resume[k], original[k]));
      },
      edits() {
        if (!this.source) return {};
        const changes = {};
        const prefs = { ...this.prefs };
        for (const key of listFields) prefs[key] = this.tagValues(key);
        if (this.salaryMode === 'range') {
          prefs.monthlyMinCny = prefs.monthlyMinCny === '' ? null : prefs.monthlyMinCny;
          prefs.monthlyMaxCny = prefs.monthlyMaxCny === '' ? null : prefs.monthlyMaxCny;
        } else {
          prefs.monthlyMinCny = this.salaryMode === 'any' ? 0 : null;
          prefs.monthlyMaxCny = null;
        }
        for (const key of ['maxDistanceKm','preferredDistanceKm']) if (prefs[key] === '') prefs[key] = null;
        prefs.companySize = this.sizeMode === 'unset' ? null : this.sizeMode === 'any' ? { mode:'any' }
          : { mode: this.sizeMode, minEmployees: this.sizeMin === '' ? null : this.sizeMin,
            maxEmployees: this.sizeMax === '' ? null : this.sizeMax };
        for (const [key, value] of Object.entries(prefs)) {
          if (different(value, this.source.preferences[key])) changes[key] = value;
        }
        return changes;
      },
      dirty() { return this.resumeChanged || Object.keys(this.edits).length > 0; },
      screeningInput() {
        if (!this.source) return '';
        const changes = this.preferenceChanges();
        delete changes.followupDays;
        delete changes.maxFollowups;
        delete changes.greeting;
        return JSON.stringify(changes);
      },
      greetingStyle() {
        return this.source?.greetingStyles?.find(item => item.id === this.prefs.greeting?.style);
      },
      greetingExample() {
        const demo = { 公司:'示例科技', 岗位:'AI 应用工程师', 需求:'售后知识检索', 场景:'设备售后团队',
          项目:'维修知识库', 成果:'工程师输入故障码就能找到维修步骤' };
        const text=this.greetingStyle?.pattern ?? this.prefs.greeting.template;
        return text.replace(/\{([^{}]+)\}/gu,(raw,key)=>Object.hasOwn(demo,key)?demo[key]:raw);
      },
      trialChanged() { return Boolean(this.screeningInput && this.screeningInput !== '{}'); },
      criteria() {
        if (!this.source) return null;
        const trial = this.trialChanged && !this.previewing && !this.previewError && this.preview?.search;
        return trial ? { ...trial, label: '本次试算' } : { ...this.source.search, label: '已保存条件' };
      },
      trialJobs() {
        const marks = new Map((this.jobs || []).map(j => [j.platform + '/' + j.id, j.favoriteAt]));
        return (this.preview?.jobs ?? []).map(job => ({ ...job, favoriteAt: marks.get(job.platform + '/' + job.id) }));
      },
      versionChanges() {
        const current = this.source?.resume;
        if (!this.historical || !current) return [];
        const names = { label:'名称', facts:'简历要点', content:'正文', attachment:'原件', fileOutdated:'附件状态' };
        return Object.keys(names).filter(key => different(current[key], this.historical[key])).map(key => names[key]);
      },
      updateCount() { return Number(this.resumeChanged) + Object.keys(this.edits).length; },
      resumeDate() { return this.resume.createdAt ? date.format(new Date(this.resume.createdAt)) : ''; },
      bodyLines() {
        return this.resume.content.split(/\r?\n/).map(line => {
          const heading = line.trim().replace(/^#{1,5}\s+|^【|[】：:]$/g, '');
          return { text: line, heading: headings.test(heading) || /^#{1,5}\s+/.test(line) };
        });
      },
      distanceSummary() {
        const p = this.prefs;
        return [p.preferredDistanceKm && p.preferredDistanceKm + ' 公里优先',
          p.maxDistanceKm && '最远 ' + p.maxDistanceKm + ' 公里'].filter(Boolean).join(' · ') || '距离不限';
      },
      salarySummary() {
        if (this.salaryMode === 'any') return '薪酬不限';
        if (this.salaryMode !== 'range') return '薪酬待定';
        const { monthlyMinCny: min, monthlyMaxCny: max } = this.prefs;
        const lower = min > 0 ? min.toLocaleString('zh-CN') : '';
        const upper = max > 0 ? max.toLocaleString('zh-CN') : '';
        if (lower && upper) return lower + '–' + upper + ' 元/月';
        if (lower) return lower + ' 元/月起';
        return upper ? upper + ' 元/月以内' : '待填薪酬范围';
      },
      preferredScheduleOptions() {
        const { accepted } = this.prefs.schedule ?? { accepted: [] };
        return Object.entries(this.source?.workScheduleLabels ?? {}).filter(([id]) => !accepted.length || accepted.includes(id));
      },
      companySummary() {
        let size = this.sizeMode === 'any' ? '人数不限' : '人数未设置';
        if (this.sizeMode === 'prefer' || this.sizeMode === 'require') {
          const min = this.sizeMin;
          const max = this.sizeMax;
          const range = min !== '' && max !== '' ? min + '–' + max + ' 人'
            : min !== '' ? min + ' 人以上' : max !== '' ? max + ' 人以内' : '';
          size = range ? range + (this.sizeMode === 'prefer' ? '优先' : '') : '待填人数范围';
        }
        return size + ' · ' + this.prefs.companies.length + ' 家有推荐偏好';
      },
      hasPdf() { return /\.pdf$/i.test(this.resume.attachment || ''); },
      canExtractPdf() { return !this.resume.content.trim() && this.hasPdf; },
      outdated() {
        const transcribed = this.pdfDraft && !this.pdfDraft.unreadablePages.length ? this.pdfDraft.content : null;
        const original = transcribed ?? this.source.resume?.content ?? '';
        return this.resume.fileOutdated || (this.resume.attachment && this.resume.content.trim() !== original);
      },
    },
    watch: {
      async active(visible) {
        if (visible && this.dirty && this.source) {
          // A map edit may have happened while a draft was open.
          try {
            this.source.homeLabel = (await request()).homeLabel;
            this.schedulePreview();
          } catch { this.error = '住址暂时无法刷新，修改仍在本页。'; }
        }
      },
      screeningInput() { this.schedulePreview(); },
      dirty(value) { this.$emit('draft', value); },
      updateCount() { if (this.dirty) this.notice = ''; },
    },
    mounted() {
      window.addEventListener('beforeunload', this.guard);
      window.addEventListener('keydown', this.shortcut);
      if (this.connected) this.load();
    },
    beforeUnmount() {
      clearTimeout(this.previewTimer);
      this.previewSeq++;
      this.historySeq++;
      window.removeEventListener('beforeunload', this.guard);
      window.removeEventListener('keydown', this.shortcut);
    },
    methods: {
      guard(event) {
        if (this.dirty) { event.preventDefault(); event.returnValue = ''; }
      },
      shortcut(event) {
        if (!this.active || !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 's') return;
        event.preventDefault();
        if (this.dirty && !this.saving && !this.extracting && !this.$el.querySelector('dialog[open]')) this.review();
      },
      fill(profile) {
        this.source = profile;
        this.resume = clone(profile.resume || emptyResume());
        this.pdfDraft = null;
        this.fillPreferences(profile.preferences);
        this.editing = !profile.resume;
        this.error = '';
        this.notice = '';
        this.conflicts = [];
        this.schedulePreview();
      },
      fillPreferences(preferences) {
        this.prefs = clone(preferences);
        const { monthlyMinCny: min, monthlyMaxCny: max } = this.prefs;
        this.salaryMode = min > 0 || max > 0 ? 'range' : min === 0 ? 'any' : 'unset';
        this.prefs.monthlyMinCny = min > 0 ? min : '';
        this.prefs.monthlyMaxCny = max ?? '';
        this.sizeMode = this.prefs.companySize?.mode ?? 'unset';
        this.sizeMin = this.prefs.companySize?.minEmployees ?? '';
        this.sizeMax = this.prefs.companySize?.maxEmployees ?? '';
        this.pending = {};
      },
      preferenceChanges() {
        const changes = clone(this.edits);
        for (const key of ['required','preferred']) if (changes[key]) changes[key] = changes[key].filter(s => s.trim());
        return changes;
      },
      schedulePreview() {
        clearTimeout(this.previewTimer);
        const seq = ++this.previewSeq;
        this.previewError = '';
        this.previewing = true;
        this.previewTimer = setTimeout(async () => {
          try {
            const problem = this.invalid(true);
            if (problem && problem[0] !== 'follow') throw new Error(problem[1]);
            const result = await request({ preferences: JSON.parse(this.screeningInput) }, '/preview');
            if (seq === this.previewSeq) this.preview = result;
          } catch (error) {
            if (seq === this.previewSeq) this.previewError = error.message || '暂时无法试算。';
          } finally { if (seq === this.previewSeq) this.previewing = false; }
        }, 260);
      },
      finishTrial() {
        this.$refs.trial.close();
        const { followupDays, maxFollowups, greeting } = this.prefs;
        this.fillPreferences({ ...this.source.preferences, followupDays, maxFollowups, greeting });
        this.notice = '已退出本次试算，正在显示已保存的条件。';
      },
      versionLabel(item) {
        return (item.current ? '当前 · ' : '') + versionDate.format(new Date(item.createdAt)) + ' · ' + item.label;
      },
      showHistory() {
        this.historyId = (this.source.history.find(item => !item.current) ?? this.source.history[0]).id;
        this.loadVersion();
        this.$refs.history.showModal();
      },
      async loadVersion() {
        const seq = ++this.historySeq;
        this.historical = null;
        this.historyError = '';
        try {
          const data = await request(null, '/version?id=' + encodeURIComponent(this.historyId));
          if (seq === this.historySeq) this.historical = data;
        } catch (error) { if (seq === this.historySeq) this.historyError = error.message; }
      },
      appendFacts() {
        const current = new Set(this.resume.facts.map(f => f.trim()));
        const extra = this.historical.facts.filter(f => !current.has(f.trim()));
        if (!extra.length) { this.historyError = '这些要点已经在当前简历中。'; return; }
        this.resume.facts.push(...extra);
        this.editing = true;
        this.$refs.history.close();
        this.$nextTick(() => { this.notice = '已在草稿中补充 ' + extra.length + ' 条要点，请核对后保存。'; });
      },
      async downloadVersion() {
        const version = this.historical;
        try { download(await request(null, '/version/attachment?id=' + encodeURIComponent(version.id)), version.attachment); }
        catch (error) { this.historyError = error.message; }
      },
      async restore() {
        if (this.saving || !this.historical || this.resumeChanged || this.historical.id === this.resume.id) return;
        this.saving = true;
        this.historyError = '';
        try {
          const data = await request({ currentId: this.resume.id, id: this.historical.id, confirm: true }, '/restore');
          this.$refs.history.close();
          if (this.dirty) {
            this.source.history = data.history;
            this.source.resume = data.resume;
            this.resume = clone(data.resume);
            this.pdfDraft = null;
            this.editing = false;
            this.schedulePreview();
          } else this.fill(data);
          this.notice = '已切换当前简历，原版本仍可在历史版本中找到。';
          this.$emit('saved');
        } catch (error) {
          this.historyError = error.message;
          this.conflicts = error.conflicts || [];
        } finally { this.saving = false; }
      },
      async load() {
        if (this.dirty && !window.confirm('重新读取会丢弃本页未保存的修改，确定继续吗？')) return;
        this.loading = true;
        this.error = '';
        try {
          this.fill(await request());
          if (['#greetings','#companies'].includes(location.hash)) this.openPreferenceSection(location.hash.slice(1));
        }
        catch (error) { this.error = error.message || '读取失败，请检查本地看板是否正在运行。'; }
        finally { this.loading = false; }
      },
      openPreferenceSection(key, block = 'start') {
        this.focusPane = 'preferences';
        this.$nextTick(() => {
          const field = this.$refs[key];
          for (let section = field?.closest('details'); section; section = section.parentElement?.closest('details')) {
            section.open = true;
          }
          field?.scrollIntoView({ block });
        });
      },
      reset() {
        if (this.dirty && !window.confirm('要撤销这次未保存的全部修改吗？')) return;
        this.fill(this.source);
      },
      tagValues(key) {
        const added = parseTags(this.pending[key] ?? '');
        const values = [...new Set([...this.prefs[key], ...added])];
        if (added.length && ['locations','roles'].includes(key) && values.includes('不限')) {
          return added.at(-1) === '不限' ? ['不限'] : values.filter(v => v !== '不限');
        }
        return values;
      },
      commitTag(key) {
        this.prefs[key] = this.tagValues(key);
        this.pending[key] = '';
      },
      moveFact(i, step) {
        this.resume.facts.splice(i + step, 0, this.resume.facts.splice(i, 1)[0]);
      },
      async addLine(items, key, value = '') {
        items.push(value);
        await this.$nextTick();
        this.$refs[key]?.at(-1)?.focus();
      },
      changeAcceptedSchedules() {
        const { accepted, preferred } = this.prefs.schedule;
        this.prefs.schedule.accepted = Object.keys(this.source.workScheduleLabels).filter(id => accepted.includes(id));
        if (accepted.length && preferred && !accepted.includes(preferred)) this.prefs.schedule.preferred = null;
      },
      insertGreeting(field) {
        const box=this.$refs.greetingText;
        const token='{'+field+'}';
        if (box.value.length + token.length - (box.selectionEnd-box.selectionStart) > 500) return;
        box.setRangeText(token,box.selectionStart,box.selectionEnd,'end');
        this.prefs.greeting.template=box.value;
        box.focus();
      },
      async importText(event) {
        const [file] = event.target.files;
        event.target.value = '';
        if (!file) return;
        this.error = '';
        if (!/\.(txt|md)$/i.test(file.name) || file.size > 400 * 1024) {
          this.error = '请选择 400 KB 以内的 UTF-8 文本或 Markdown 文件。';
          return;
        }
        try {
          const content = new TextDecoder('utf-8', { fatal:true }).decode(await file.arrayBuffer()).trim();
          if (!content || content.includes('\u0000')) throw new Error();
          if (this.resume.content && !window.confirm('用文件内容替换编辑区里的简历正文？保存前仍可撤销。')) return;
          if (!this.resume.label) this.resume.label = file.name.replace(/\.[^.]+$/, '');
          this.resume.content = content;
          this.notice = '已读入正文，请一并核对简历要点。';
        } catch { this.error = '未能读出正文，请使用 UTF-8 文本或直接粘贴。'; }
      },
      async extractCurrentPdf() {
        if (this.extracting || !this.canExtractPdf) return;
        this.error = '';
        this.notice = '';
        this.extracting = true;
        let draftNote;
        try {
          const result = await request(null, '/pdf-text?id=' + encodeURIComponent(this.resume.id));
          if (this.resume.id !== result.id || this.resume.content.trim()) return;
          this.pdfDraft = result;
          this.resume.content = result.content;
          this.editing = true;
          this.focusPane = 'resume';
          draftNote = result.unreadablePages.length
            ? '已提取可读页面。第 ' + result.unreadablePages.join('、') + ' 页需对照原件补充。'
            : '已从原件提取正文，可以编辑并保存。';
        } catch (error) { this.error = error.message; }
        finally { this.extracting = false; }
        if (draftNote) {
          await this.$nextTick();
          this.notice = draftNote;
          this.$refs.resumeBody?.focus();
        }
      },
      downloadText() {
        download(new Blob([this.resume.content], {type:'text/plain;charset=utf-8'}), (this.resume.label || '简历') + '.txt');
      },
      async downloadAttachment() {
        try { download(await request(null, '/attachment?id=' + encodeURIComponent(this.resume.id)), this.resume.attachment); }
        catch (error) { this.error = error.message; }
      },
      invalid(preferencesOnly = false) {
        const p = this.prefs;
        if (!preferencesOnly && this.resumeChanged) {
          if (!this.resume.label.trim()) return ['resume','请填写简历名称。'];
          if (!this.resume.content.trim()) return ['resume','请填写简历正文。'];
          if (!this.resume.facts.some(s => s.trim())) return ['resume','请添加至少一条简历要点。'];
        }
        if (this.salaryMode === 'range') {
          const min = p.monthlyMinCny;
          const max = p.monthlyMaxCny;
          if (min === '' && max === '') return ['salary','薪酬下限和上限至少填写一项。'];
          if ([min,max].some(value => value !== '' && (!Number.isSafeInteger(value) || value <= 0))) {
            return ['salary','月薪请填写大于 0 的整数。'];
          }
          if (min !== '' && max !== '' && min > max) return ['salary','薪酬下限不能超过上限。'];
        }
        for (const n of [p.maxDistanceKm,p.preferredDistanceKm]) {
          if (n !== '' && n != null && !(Number.isFinite(n) && n > 0)) return ['distance','距离应大于 0，留空可清除。'];
        }
        if (p.maxDistanceKm && p.preferredDistanceKm > p.maxDistanceKm) return ['distance','优先距离不能大于最大距离。'];
        if (['prefer','require'].includes(this.sizeMode)) {
          if (this.sizeMin === '' && this.sizeMax === '') return ['companies','请至少填写一个公司人数界限。'];
          if ([this.sizeMin,this.sizeMax].some(n => n !== '' && (!Number.isSafeInteger(n) || n < 0))) return ['companies','人数请填写非负整数。'];
          if (this.sizeMin !== '' && this.sizeMax !== '' && this.sizeMin > this.sizeMax) return ['companies','公司人数下限不能大于上限。'];
        }
        if (p.companies.some(row => !row.name.trim())) return ['companies','请填写公司名，或移除空白行。'];
        if (!preferencesOnly && p.greeting.style==='custom' && !p.greeting.template.trim()) return ['greetings','请填写自定义招呼。'];
        if (!preferencesOnly && /[{}]/.test(this.source.greetingFields.reduce(
          (text,key)=>text.replaceAll('{'+key+'}',''),p.greeting.template))) {
          return ['greetings','请在「自定义」里检查括号，只使用下方提供的变量。'];
        }
        if ([p.maxFollowups,p.followupDays].some(n => !Number.isSafeInteger(n) || n < 0)) return ['follow','请填写非负整数作为跟进间隔和次数。'];
        return null;
      },
      review() {
        for (const key of listFields) this.commitTag(key);
        this.error = '';
        this.notice = '';
        const problem = this.invalid();
        if (problem) {
          const [key, text] = problem;
          this.error = text;
          if (key === 'resume') {
            this.editing = true;
            this.focusPane = 'resume';
            this.$nextTick(() => this.$refs.resume?.scrollIntoView({ block:'start' }));
          } else this.openPreferenceSection(key, 'center');
          return;
        }
        if (!this.dirty) return;
        if (!this.resumeChanged) return this.save();
        this.$refs.confirm.showModal();
        this.$refs.confirm.scrollTop = 0;
      },
      async save() {
        if (this.saving) return;
        this.$refs.confirm?.close();
        const changes = this.preferenceChanges();
        const payload = { preferences: changes, versions: this.source.versions };
        if (this.resumeChanged) {
          const { id, label, content, facts } = this.resume;
          payload.resume = { id, label, content, facts: facts.filter(s => s.trim()) };
          if (this.pdfDraft) payload.resume.pdfDraft = true;
        }
        this.saving = true;
        try {
          this.fill(await request(payload));
          this.notice = '已保存，新的求职对话会使用这份档案。';
          this.$emit('saved');
        } catch (error) {
          this.conflicts = error.conflicts || [];
          this.error = error.message || '未保存，请检查本地看板连接。';
        } finally { this.saving = false; }
      },
    },
    template: `
      <section class="profile-page" aria-label="简历与偏好">
        <div class="profile-top">
          <div class="page-heading">
            <div><h1>简历与偏好</h1><p>与求职助手共用本机档案，保存后生效。</p></div>
            <div v-if="connected" class="profile-actions">
              <span class="change-count" v-if="dirty">已改 {{ updateCount }} 项</span>
              <button type="button" class="button" v-if="dirty" :disabled="saving || loading || extracting" @click="reset">撤销修改</button>
              <button type="button" class="button" v-if="!dirty || conflicts.length" :disabled="saving || loading || extracting" @click="load">重新读取</button>
              <button type="button" class="button primary" :disabled="saving || loading || extracting || !dirty" @click="review">{{ saving ? '正在保存…' : trialChanged && !resumeChanged ? '保存为长期偏好' : '保存修改' }}</button>
            </div>
          </div>
          <p class="status-line" v-if="!connected">请运行「打开投递看板」后再查看或编辑档案。离线快照不包含简历。</p>
          <p class="status-line" v-else-if="loading" role="status">正在读取本地档案…</p>
          <p class="status-line" v-else-if="extracting" role="status">正在从 PDF 读取正文…</p>
          <p class="status-line error" v-else-if="error" role="alert">{{ error }}
            <template v-if="conflicts.length">发生冲突的项目为{{ conflicts.map(k => titles[k]).join('、') }}。请保留需要的草稿，再重新读取。</template>
          </p>
          <p class="profile-saved" role="status" v-else-if="notice">{{ notice }}</p>
          <div class="pane-switch" v-if="source">
            <button type="button" v-for="(title,id) in {resume:'我的简历',preferences:'求职偏好'}" :key="id"
              :aria-pressed="focusPane === id" @click="focusPane = id">{{ title }}</button>
          </div>
          <div class="trial-strip" :class="{ 'on-resume': focusPane === 'resume' }" v-if="source">
            <p v-if="criteria" class="trial-criteria">
              <b>{{ criteria.label }}</b>{{ criteria.summary || '尚未设置' }}
              <span v-if="criteria.missing?.length"> · 待补 {{ criteria.missing.join('、') }}</span>
            </p>
            <div aria-live="polite">
              <span v-if="previewError">{{ previewError }}</span>
              <span v-else-if="previewing || !preview">正在试算本地岗位…</span>
              <span v-else-if="!prefs.platforms.length">请先选择求职平台。</span>
              <span v-else-if="!jobs.length">在对话中让求职助手找岗位后，这里会实时显示筛选结果。</span>
              <template v-else>
                <span>本地 {{ preview.after.total }} 个</span>
                <strong>通过初筛 <template v-if="trialChanged && preview.before.eligible !== preview.after.eligible">{{ preview.before.eligible }} → </template>{{ preview.after.eligible }}</strong>
                <span>其中未跟踪 {{ preview.after.untracked }}</span>
                <span>待核实 {{ preview.after.review }}</span>
                <span>已排除 {{ preview.after.excluded }}</span>
                <span v-if="!preview.after.eligible && preview.exclusions?.length">
                  主要排除原因 {{ preview.exclusions.slice(0,2).map(item => item.reason + ' ' + item.count + ' 个').join('、') }}
                </span>
              </template>
            </div>
            <button class="profile-link" v-if="jobs.length" type="button" :disabled="previewing || !preview || !!previewError || !prefs.platforms.length || saving"
              @click="$refs.trial.showModal()">{{ trialChanged ? '仅本次筛选' : '查看岗位' }}</button>
          </div>
        </div>

        <fieldset class="profile-layout" v-if="source" :disabled="saving || loading || extracting">
          <article ref="resume" class="panel profile-paper" :class="{ 'pane-active': focusPane === 'resume' }">
            <div class="paper-head">
              <div class="paper-title">
                <span class="sheet-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round"><path d="M14 3H5v18h14V8zM14 3v5h5M8 12h8M8 16h5"/></svg></span>
                <div><h2>{{ source.resume ? '当前简历' : '添加简历' }}</h2>
                  <small v-if="resumeDate">{{ resumeDate }} 保存的版本</small><small v-else>粘贴简历或导入文本</small>
                </div>
              </div>
              <div class="profile-actions">
                <button class="profile-link" type="button" v-if="source.history?.length" @click="showHistory">历史版本</button>
                <button class="button" type="button" @click="editing = !editing">{{ editing ? '预览简历' : '编辑简历' }}</button>
              </div>
            </div>
            <div class="paper-content">
              <div v-if="!editing" class="resume-name">{{ resume.label || '未命名简历' }}</div>
              <div class="resume-links" v-if="resume.content || resume.attachment">
                <button v-if="resume.content" class="profile-link" type="button" @click="downloadText">下载文本</button>
                <button v-if="resume.attachment" class="profile-link" type="button" :title="resume.attachment" @click="downloadAttachment">
                  {{ hasPdf ? '下载 PDF 原件' : '下载原件' }}
                </button>
              </div>
              <p v-if="outdated" class="profile-help attachment-note">正文已更新。使用附件投递前，请用求职助手更新原件。</p>

              <template v-if="editing">
                <label>简历名称<input v-model="resume.label" type="text" placeholder="例如 AI 应用开发"></label>
                <div class="profile-subhead">
                  <h3>简历正文</h3>
                  <div class="resume-links">
                    <button v-if="canExtractPdf" type="button" class="profile-link" @click="extractCurrentPdf">提取 PDF 正文</button>
                    <button class="profile-link" type="button" @click="$refs.file.click()">导入 TXT / MD</button>
                  </div>
                  <input type="file" hidden ref="file" accept=".txt,.md" @change="importText">
                </div>
                <textarea ref="resumeBody" class="resume-input" rows="15" aria-label="简历正文"
                  v-model="resume.content" placeholder="粘贴简历正文，可按工作经历、项目经历、教育经历分段"></textarea>
                <div class="text-foot"><small>{{ resume.content.length.toLocaleString('zh-CN') }} 字符</small></div>

                <div class="profile-subhead"><h3>简历要点</h3>
                  <button type="button" class="profile-link" @click="addLine(resume.facts,'facts')">＋ 添加要点</button>
                </div>
                <p class="profile-help">供岗位匹配和招呼文案使用，至少填写一条。</p>
                <div v-for="(fact,i) in resume.facts" :key="i" class="fact-line">
                  <textarea rows="2" ref="facts" :aria-label="'简历要点 ' + (i + 1)" v-model="resume.facts[i]" placeholder="你做了什么，带来了哪些结果"></textarea>
                  <div class="fact-tools">
                    <button class="icon-action" type="button" :disabled="!i" @click="moveFact(i,-1)" :aria-label="'上移要点 ' + (i + 1)">↑</button>
                    <button class="icon-action" type="button" :disabled="i === resume.facts.length - 1" @click="moveFact(i,1)" :aria-label="'下移要点 ' + (i + 1)">↓</button>
                    <button class="icon-action remove" type="button" @click="resume.facts.splice(i,1)" :aria-label="'移除要点 ' + (i + 1)">×</button>
                  </div>
                </div>
              </template>
              <template v-else>
                <div class="profile-subhead"><h3>简历正文</h3></div>
                <div v-if="resume.content" class="resume-text resume-preview" role="region" aria-label="简历正文" tabindex="0">
                  <template v-for="(line,i) in bodyLines" :key="i">
                    <h4 v-if="line.heading">{{ line.text }}</h4>
                    <p v-else>{{ line.text }}</p>
                  </template>
                </div>
                <div v-else-if="canExtractPdf" class="resume-empty">
                  <p class="profile-help">当前简历已保存 PDF，可以把原件文字提取到编辑区。</p>
                  <button type="button" class="button" @click="extractCurrentPdf">提取 PDF 正文</button>
                </div>
                <p v-else class="profile-help">点击「编辑简历」补充正文。</p>
                <details class="resume-facts" v-if="resume.facts.some(f => f.trim())">
                  <summary>简历要点<span>{{ resume.facts.filter(f => f.trim()).length }} 条</span></summary>
                  <ul><li v-for="(fact,i) in resume.facts.filter(f => f.trim())" :key="i">{{ fact }}</li></ul>
                </details>
              </template>
            </div>
          </article>

          <aside class="panel preferences" :class="{ 'pane-active': focusPane === 'preferences' }">
            <div class="paper-head"><h2>求职偏好</h2></div>
            <details open ref="basics">
              <summary>岗位筛选<span>{{ salarySummary }}</span></summary>
              <div class="pref-fields">
                <section class="pref-section">
                  <h3>岗位条件</h3>
                  <div class="pref-pair">
                    <tag-field v-for="key in ['locations','roles']" :key="key" :label="titles[key]" :items="prefs[key]"
                      :pending="pending[key]" :placeholder="key === 'locations' ? '城市、远程或不限' : '例如 AI 应用开发'"
                      @type="pending[key] = $event" @commit="commitTag(key)" @remove="prefs[key].splice($event,1)"></tag-field>
                  </div>
                  <div class="pref-pair job-basics-options">
                    <label>可投岗位学历<select v-model="prefs.educationMax">
                      <option :value="null">未设置</option><option v-for="(name,id) in degrees" :key="id" :value="id">{{ name }}</option>
                    </select></label>
                    <fieldset class="platform-picks">
                      <legend>求职平台</legend>
                      <label v-for="(name,id) in platforms" :key="id"><input type="checkbox" :value="id" v-model="prefs.platforms">{{ name }}</label>
                    </fieldset>
                  </div>
                </section>

                <section class="pref-section" ref="salary">
                  <h3>薪资与作息</h3>
                  <div class="pay-fields" :class="{ 'has-range': salaryMode === 'range' }">
                    <label :class="{ 'pref-inline': salaryMode !== 'range' }">薪酬范围
                      <select v-model="salaryMode" aria-label="薪酬范围设置">
                        <option value="unset">待定</option><option value="any">不限</option><option value="range">设置范围</option>
                      </select>
                    </label>
                    <template v-if="salaryMode === 'range'">
                      <label>下限<input type="number" min="1" step="1" v-model.number="prefs.monthlyMinCny" placeholder="不限" aria-describedby="salary-help"></label>
                      <label>上限<input type="number" min="1" step="1" v-model.number="prefs.monthlyMaxCny" placeholder="不限" aria-describedby="salary-help"></label>
                    </template>
                  </div>
                  <p v-if="salaryMode === 'range'" id="salary-help" class="profile-help">单位为元/月，至少填一项。按岗位月薪起点筛选。</p>

                  <fieldset class="platform-picks schedule-picks">
                    <legend>可接受的作息<span class="profile-help" v-if="!prefs.schedule.accepted.length"> · 不限</span></legend>
                    <label v-for="(name,id) in source.workScheduleLabels" :key="id">
                      <input v-model="prefs.schedule.accepted" type="checkbox" :value="id" @change="changeAcceptedSchedules">{{ name }}
                    </label>
                  </fieldset>
                  <label class="pref-inline">首选作息
                    <select v-model="prefs.schedule.preferred" aria-label="首选作息">
                      <option :value="null">无首选</option>
                      <option v-for="[id,label] in preferredScheduleOptions" :key="id" :value="id">{{ label }}</option>
                    </select>
                  </label>
                </section>
                <div class="pref-options">
                  <details class="pref-extra" ref="companies">
                    <summary>公司偏好<span>{{ companySummary }}</span></summary>
                    <div class="pref-fields">
                      <label>公司人数<select v-model="sizeMode"><option value="unset">未设置</option><option value="any">不限</option><option value="prefer">优先考虑指定规模</option><option value="require">只看指定规模</option></select></label>
                      <div class="pref-pair" v-if="sizeMode === 'prefer' || sizeMode === 'require'">
                        <label>最少人数<input type="number" min="0" v-model.number="sizeMin" placeholder="不限"></label>
                        <label>最多人数<input type="number" min="0" v-model.number="sizeMax" placeholder="不限"></label>
                      </div>
                      <div class="profile-subhead">
                        <h3>公司推荐偏好</h3>
                        <button class="profile-link" type="button" @click="addLine(prefs.companies,'companyRows',{name:'',mode:'prefer'})">＋ 添加偏好</button>
                      </div>
                      <div class="company-line" v-for="(company,i) in prefs.companies" :key="i">
                        <input ref="companyRows" :aria-label="'公司名称 ' + (i+1)" type="text" placeholder="公司名称" v-model="company.name">
                        <select :aria-label="'公司偏好 ' + (i+1)" v-model="company.mode">
                          <option v-for="(name,id) in companyModes" :key="id" :value="id">{{ name }}</option>
                        </select>
                        <button class="icon-action remove" :aria-label="'移除公司 ' + (i+1)" type="button" @click="prefs.companies.splice(i,1)">×</button>
                      </div>
                      <p class="profile-help">按公司名称或已核实的全称匹配。面试结果可以在「面试」中登记。</p>
                    </div>
                  </details>
                  <details class="pref-extra" ref="conditions">
                    <summary>其他条件<span>{{ prefs.required.length }} 项必须 · {{ prefs.preferred.length }} 项优先</span></summary>
                    <div class="pref-fields">
                      <template v-for="key in ['required','preferred']" :key="key">
                        <div class="profile-subhead"><h3>{{ titles[key] }}</h3>
                          <button class="profile-link" type="button" @click="addLine(prefs[key],key)">＋ 添加{{ titles[key] }}</button>
                        </div>
                        <div v-for="(value,i) in prefs[key]" :key="i" class="fact-line">
                          <textarea :ref="key" rows="2" :aria-label="titles[key] + ' ' + (i + 1)" v-model="prefs[key][i]" :placeholder="key === 'required' ? '例如 不接受外包' : '例如 自研产品优先'"></textarea>
                          <button type="button" class="icon-action remove" :aria-label="'移除' + titles[key] + (i + 1)" @click="prefs[key].splice(i,1)">×</button>
                        </div>
                      </template>
                    </div>
                  </details>
                </div>
              </div>
            </details>
            <details ref="distance">
              <summary>距离与区域<span>{{ distanceSummary }}</span></summary>
              <div class="pref-fields">
                <div class="pref-home"><span>{{ source.homeLabel || '尚未设置住址' }}</span><button class="profile-link" type="button" @click="$emit('map')">{{ source.homeLabel ? '在地图修改' : '去地图设置' }}</button></div>
                <div class="pref-pair">
                  <label>优先距离（公里）<input type="number" step="any" min="0" v-model.number="prefs.preferredDistanceKm" placeholder="不限"></label>
                  <label>最大距离（公里）<input type="number" step="any" min="0" v-model.number="prefs.maxDistanceKm" placeholder="不限"></label>
                </div>
                <label>无法确认距离时<select v-model="prefs.unknownDistance"><option value="review">设了距离上限时待核实</option><option value="keep">保留候选</option><option value="exclude">排除岗位</option></select></label>
                <p class="profile-help">按住址到实际工作地点的直线距离计算。清空两个距离即可取消限制。</p>
                <tag-field v-for="key in ['preferredAreas','excludedAreas']" :key="key" :label="titles[key]" :items="prefs[key]"
                  :pending="pending[key]" placeholder="输入区、镇或街道" @type="pending[key] = $event" @commit="commitTag(key)" @remove="prefs[key].splice($event,1)"></tag-field>
              </div>
            </details>
            <details ref="communication">
              <summary>招呼与跟进<span>{{ greetingStyle?.label }} · {{ prefs.maxFollowups === 0 ? '跟进暂停' : '最多 ' + prefs.maxFollowups + ' 次' }}</span></summary>
              <section ref="greetings" class="pref-group pref-fields" v-if="greetingStyle">
                <h3>招呼文案</h3>
                <label>首次打招呼的方式
                  <select v-model="prefs.greeting.style">
                    <option v-for="style in source.greetingStyles" :key="style.id" :value="style.id">{{ style.label }}{{ style.id==='project'?'（推荐）':'' }}</option>
                  </select>
                </label>
                <p class="profile-help">{{ greetingStyle.hint }}</p>
                <template v-if="prefs.greeting.style==='custom'">
                  <label>自定义招呼
                    <textarea ref="greetingText" rows="4" v-model="prefs.greeting.template" maxlength="500"
                      placeholder="例如　做过{项目}，{成果}。看您在招{岗位}，想聊聊。"></textarea>
                  </label>
                  <div class="greeting-insert">
                    <button class="button" type="button" v-for="field in source.greetingFields" :key="field" @click="insertGreeting(field)">＋ {{ field }}</button>
                  </div>
                  <small class="profile-help">点一下插入变量，发前由求职助手按岗位和简历填写。已写 {{ prefs.greeting.template.length }} 字。</small>
                </template>
                <div class="greeting-preview" v-if="greetingExample">
                  <small>{{ prefs.greeting.style==='custom' && !prefs.greeting.template.includes('{') ? '文案预览' : '示例预览（演示资料）' }}</small>
                  <p>{{ greetingExample }}</p>
                </div>
                <p class="profile-help">保存只改变首次招呼的写法。跟进会参考历史消息，避免反复发送同一段话。</p>
              </section>
              <section ref="follow" class="pref-group pref-fields">
                <h3>HR 跟进</h3>
                <div class="pref-pair">
                  <label>最少间隔（天）<input type="number" min="0" v-model.number="prefs.followupDays"></label>
                  <label>每个会话最多跟进（次）<input type="number" min="0" v-model.number="prefs.maxFollowups"></label>
                </div>
                <p v-if="prefs.maxFollowups > 0 && prefs.followupDays > 0" class="profile-help">跟进满 {{ prefs.maxFollowups }} 次后，再等 {{ prefs.followupDays }} 天仍无回复，自动归档该岗位。收到回复后重新显示在沟通中。</p>
                <p v-else class="profile-help">次数设为 0 可暂停跟进。间隔或次数为 0 时暂停自动归档。</p>
              </section>
            </details>
          </aside>
        </fieldset>

        <dialog ref="trial" class="resume-confirm trial-dialog" aria-labelledby="trial-title" v-if="source">
          <div class="confirm-heading">
            <h2 id="trial-title">{{ trialChanged ? '本次筛选' : '本地岗位' }}</h2>
            <p>只查看本地结果，不会改动长期偏好或投递简历。点击收藏会单独保存。</p>
            <p v-if="listingNotice" role="status">{{ listingNotice }}</p>
          </div>
          <div class="confirm-body">
            <job-list temporary :jobs="trialJobs" :platforms="platforms" :connected="connected" :busy="busy"
              @change="(job,action) => $emit('change',job,action)"></job-list>
          </div>
          <div class="confirm-actions">
            <button type="button" class="button" @click="$refs.trial.close()">返回调整</button>
            <button type="button" v-if="trialChanged" class="button primary" @click="finishTrial">结束并撤销试算</button>
          </div>
        </dialog>
        <dialog ref="history" v-if="source" class="resume-confirm history-dialog" aria-labelledby="history-title"
          @close="historySeq++; historical = null">
          <div class="confirm-heading">
            <h2 id="history-title">简历历史版本</h2>
            <p>{{ source.history?.length === 1 ? '目前只有一个版本。下次保存修改后，可以在这里恢复旧版。' : '选择版本预览。恢复后仅切换本地当前简历，已投递的记录会保留。' }}</p>
            <select aria-label="选择简历版本" v-model="historyId" :disabled="saving" @change="loadVersion">
              <option v-for="item in source.history" :key="item.id" :value="item.id">{{ versionLabel(item) }}</option>
            </select>
            <p v-if="historyError" class="status-line error" role="alert">{{ historyError }}</p>
          </div>
          <div class="confirm-body" v-if="historical" :key="historical.id">
            <p class="profile-help" v-if="versionChanges.length">和当前版本有差异的部分为{{ versionChanges.join('、') }}。</p>
            <h3>{{ historical.label }}</h3>
            <ul><li v-for="(fact,i) in historical.facts" :key="i">{{ fact }}</li></ul>
            <button class="profile-link" type="button" v-if="historical.attachment" @click="downloadVersion">下载原件 · {{ historical.attachment }}{{ historical.fileOutdated ? '（需要更新）' : '' }}</button>
            <p class="resume-text" v-if="historical.content">{{ historical.content }}</p>
            <p class="profile-help" v-else-if="historical.attachment">这个版本没有保存正文，恢复前可以先下载原件核对。</p>
            <p class="profile-help" v-else>这个版本仅保留了要点。你可以把要点加入当前简历的草稿，原有内容会保留。</p>
          </div>
          <div class="confirm-body" v-else>{{ historyError ? '' : '正在读取简历…' }}</div>
          <div class="confirm-actions">
            <small v-if="resumeChanged && (historical?.content || historical?.attachment)">切换版本前，请先保存或撤销简历修改。</small>
            <button type="button" class="button" :disabled="saving" @click="$refs.history.close()">关闭</button>
            <button type="button" class="button primary" v-if="historical && !historical.content && !historical.attachment && historyId !== resume.id"
              :disabled="saving || !historical.facts.length" @click="appendFacts">将要点加入草稿</button>
            <button type="button" class="button primary" v-else-if="historyId !== resume.id" :disabled="saving || !historical || resumeChanged" @click="restore">确认恢复此版本</button>
          </div>
        </dialog>
        <dialog ref="confirm" class="resume-confirm" aria-labelledby="profile-confirm-title" v-if="source">
          <div class="confirm-heading"><h2 id="profile-confirm-title">确认当前简历</h2>
            <p>保存后求职助手将使用这份简历，历史投递保留原版本。招聘网站的简历不会自动修改。</p>
          </div>
          <div class="confirm-body">
            <h3>{{ resume.label }}</h3>
            <ul><li v-for="(fact,i) in resume.facts.filter(f => f.trim())" :key="i">{{ fact }}</li></ul>
            <p class="resume-text">{{ resume.content }}</p>
          </div>
          <div class="confirm-actions">
            <small v-if="Object.keys(edits).length">同时保存 {{ Object.keys(edits).length }} 项偏好</small>
            <button type="button" class="button" @click="$refs.confirm.close()">返回编辑</button>
            <button type="button" class="button primary" @click="save">确认保存</button>
          </div>
        </dialog>
      </section>
    `,
  };
})();
