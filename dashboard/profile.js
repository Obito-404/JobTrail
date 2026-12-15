(() => {
  'use strict';

  const clone = data => JSON.parse(JSON.stringify(data));
  const different = (a, b) => JSON.stringify(a) !== JSON.stringify(b);
  const emptyResume = () => ({ id: null, label: '', content: '', facts: [] });
  const date = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', dateStyle: 'medium' });
  const versionDate = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', dateStyle: 'short', timeStyle: 'medium' });
  const degrees = { any: '不限', middle_school: '初中及以下', high_school: '高中及以下', associate: '大专及以下',
    bachelor: '本科及以下', master: '硕士及以下', doctorate: '博士及以下' };
  const companyModes = { prefer: '优先推荐', avoid: '降低推荐', blocked: '黑名单' };
  const titles = { resume: '简历', locations: '工作地点', roles: '岗位方向', monthlyMinCny: '最低月薪',
    doubleWeekend: '双休', platforms: '求职平台', educationMax: '学历门槛', companySize: '公司人数',
    required: '必须条件', preferred: '优先条件', maxDistanceKm: '最大距离', preferredDistanceKm: '优先距离',
    unknownDistance: '未知距离', preferredAreas: '优先区域', excludedAreas: '排除区域', companies: '公司名单',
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
    template: '#profile-panel',
    components: { 'tag-field': TagField },
    props: { active: Boolean, connected: Boolean, platforms: Object, initialPane: String, jobs: Array,
      busy: Boolean, listingNotice: String },
    emits: ['saved', 'draft', 'map', 'change'],
    data() {
      return {
        source: null, resume: emptyResume(), prefs: {}, pending: {}, salaryMode: 'unset',
        sizeMode: 'unset', sizeMin: '', sizeMax: '', editing: false, focusPane: this.initialPane || 'resume',
        loading: false, saving: false, error: '', notice: '', conflicts: [],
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
        if (this.salaryMode === 'unset') prefs.monthlyMinCny = null;
        if (this.salaryMode === 'any') prefs.monthlyMinCny = 0;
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
      companySummary() {
        const sizes = { prefer:'人数优先', require:'限制人数', any:'人数不限', unset:'人数未设置' };
        return sizes[this.sizeMode] + ' · ' + this.prefs.companies.length + ' 家公司';
      },
      outdated() {
        return this.resume.fileOutdated || (this.resume.attachment && this.resume.content.trim() !== this.source.resume?.content);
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
        if (this.dirty && !this.saving && !this.$el.querySelector('dialog[open]')) this.review();
      },
      fill(profile) {
        this.source = profile;
        this.resume = clone(profile.resume || emptyResume());
        this.fillPreferences(profile.preferences);
        this.editing = !profile.resume;
        this.error = '';
        this.notice = '';
        this.conflicts = [];
        this.schedulePreview();
      },
      fillPreferences(preferences) {
        this.prefs = clone(preferences);
        this.salaryMode = this.prefs.monthlyMinCny == null ? 'unset' : this.prefs.monthlyMinCny === 0 ? 'any' : 'min';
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
        this.notice = '已结束本次筛选，长期偏好未变。';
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
          if (location.hash === '#greetings') this.showGreetings();
        }
        catch (error) { this.error = error.message || '读取失败，请检查本地看板是否正在运行。'; }
        finally { this.loading = false; }
      },
      showGreetings() {
        this.focusPane='preferences';
        this.$nextTick(()=>{
          const section=this.$refs.greetings;
          if (section) {
            section.open=true;
            section.scrollIntoView({block:'start'});
          }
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
      changeSalary() {
        if (this.salaryMode === 'min' && !this.prefs.monthlyMinCny) this.prefs.monthlyMinCny = '';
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
          if (!this.resume.content.trim() && (!this.resume.attachment || this.source.resume?.content)) return ['resume','请填写简历正文。'];
          if (!this.resume.facts.some(s => s.trim())) return ['resume','请添加至少一条简历要点。'];
        }
        if (this.salaryMode === 'min' && !(Number.isSafeInteger(p.monthlyMinCny) && p.monthlyMinCny > 0)) {
          return ['basics','请填写正整数月薪，或选择待定或不限。'];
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
          if (key === 'resume') this.editing = true;
          else this.$refs[key].open = true;
          this.focusPane = key === 'resume' ? key : 'preferences';
          this.error = text;
          this.$nextTick(() => this.$refs[key]?.scrollIntoView({block:'center'}));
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
  };
})();
