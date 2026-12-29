(() => {
  'use strict';

  const clone = data => JSON.parse(JSON.stringify(data));
  const different = (a, b) => JSON.stringify(a) !== JSON.stringify(b);
  const degrees = { any: '不限', middle_school: '初中及以下', high_school: '高中及以下', associate: '大专及以下',
    bachelor: '本科及以下', master: '硕士及以下', doctorate: '博士及以下' };
  const companyModes = { prefer: '优先推荐', avoid: '降低优先级', blocked: '屏蔽（不投递）' };
  const manualApplyModes = { skip:'只筛选，不投递', direct:'符合条件直接投' };
  // Compare the same two choices on load and save. An unrelated edit keeps a stored 'ask' intact.
  const editorPrefs = prefs => ({ ...prefs, manualApply:prefs.manualApply === 'direct' ? 'direct' : 'skip' });
  const titles = { resume: '简历', locations: '工作地点', roles: '岗位方向', monthlyMinCny: '薪酬下限', monthlyMaxCny: '薪酬上限',
    schedule: '作息偏好', doubleWeekend: '作息偏好', platforms: '求职平台', educationMax: '学历门槛', companySize: '公司人数',
    manualApply: '手动搜岗后', allowReviewCategories: '条件不明确时投递',
    required: '必须条件', preferred: '优先条件', maxDistanceKm: '最大距离', preferredDistanceKm: '优先距离',
    unknownDistance: '未知距离', preferredAreas: '优先区域', excludedAreas: '排除区域', companies: '公司推荐偏好',
    followupDays: '跟进间隔', maxFollowups: '跟进次数', greeting:'招呼文案' };
  const parseTags = text => text.split(/[,，、;；\n]/).map(s => s.trim()).filter(Boolean);
  const listFields = ['locations','roles','preferredAreas','excludedAreas'];
  const reviewHints = { 作息:'未说明双休、大小周等', 公司条件:'未披露公司人数、招聘主体等', 学历:'未标注学历要求', 薪资:'面议或未标明月薪下限',
    地点与距离:'实际地址或距离不明确', 岗位匹配:'职责或经验要求有待确认', 其他:'其余未知条件' };

  async function request(data, path = '') {
    const headers = { 'X-JobTrail-Profile': '1' };
    const options = { headers, cache: 'no-store' };
    if (!data && typeof AbortSignal!=='undefined' && AbortSignal.timeout) options.signal=AbortSignal.timeout(15000);
    if(path==='/import-pdf'){
      headers['Content-Type']='application/pdf';
      options.method='POST';
      options.body=data;
    } else if (data) {
      headers['Content-Type'] = 'application/json';
      options.method = 'POST';
      options.body = JSON.stringify(data);
    }
    const response = await fetch('./api/profile' + path, options);
    if (response.ok && (path.includes('/attachment?') || path==='/resume-pdf')) return response.blob();
    const payload = await response.json();
    if (!response.ok) {
      const error = new Error(payload.error || '无法读取本地档案。');
      error.conflicts = payload.conflicts;
      throw error;
    }
    return payload;
  }

  window.JobTrailProfileRequest=request;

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
    props: { active: Boolean, connected: Boolean, platforms: Object, jobs: Array,
      busy: Boolean, listingNotice: String },
    emits: ['saved', 'draft', 'map', 'change'],
    data() {
      return {
        source: null, prefs: {}, pending: {}, salaryMode: 'unset', overviewMode: true,
        loading: false, saving: false, error: '', notice: '', conflicts: [], externalUpdate:false,
        preview: null, previewError: '', previewTimer: null, previewSeq: 0, previewing: false,
        degrees, companyModes, titles, reviewHints, manualApplyModes, reauthorizeManualApply:false,
      };
    },
    computed: {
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
        const saved = editorPrefs(this.source.preferences);
        for (const [key, value] of Object.entries(prefs)) {
          if (different(value, saved[key])) changes[key] = value;
        }
        // Reconfirming a changed account deliberately resubmits the same mode.
        if (this.reauthorizeManualApply && prefs.manualApply === 'direct') changes.manualApply = 'direct';
        return changes;
      },
      dirty() { return Object.keys(this.edits).length > 0; },
      screeningInput() {
        if (!this.source) return '';
        const changes = this.preferenceChanges();
        delete changes.followupDays;
        delete changes.maxFollowups;
        delete changes.greeting;
        delete changes.manualApply;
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
      updateCount(){return Object.keys(this.edits).length;},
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
      sizeUnrestricted() { return !this.prefs.companySize || this.prefs.companySize.mode === 'any'; },
      sizeSelected() {
        if (this.sizeUnrestricted) return [];
        const size = this.prefs.companySize;
        return size.bands ?? this.source.companySizeBands.filter(band =>
          band.minEmployees === (size.minEmployees ?? 0) && band.maxEmployees === size.maxEmployees).map(band => band.id);
      },
      legacySizeLabel() {
        if (this.sizeUnrestricted || this.sizeSelected.length) return '';
        const { minEmployees: min, maxEmployees: max } = this.prefs.companySize;
        return min == null ? max + ' 人以内' : max == null ? min + ' 人以上' : min + '–' + max + ' 人';
      },
      companySummary() {
        const size = this.prefs.companySize;
        const selected = this.source?.companySizeBands.filter(band => this.sizeSelected.includes(band.id)).map(band => band.label).join('、');
        const range = this.sizeUnrestricted ? '人数不限' : (selected || this.legacySizeLabel) + (size.mode === 'prefer' ? '优先' : '');
        return range + (this.prefs.companies.length ? ' · ' + this.prefs.companies.length + ' 家有偏好' : '');
      },
      reviewAllowanceSummary() {
        const allowed = this.prefs.allowReviewCategories ?? [];
        return allowed.length ? allowed.join('、') : '全部先核实';
      },
      manualAccounts() {
        return (this.prefs.platforms ?? []).map(platform => {
          const account = this.source.manualApplyAccounts?.find(row => row.platform === platform);
          const name = this.platforms[platform] || platform;
          return { platform, display:account?.label ? name + ' · ' + account.label : name,
            verified:!!account?.label, authorized:!!account?.authorized };
        });
      },
      pendingAccounts() {
        return this.manualAccounts.filter(row => row.verified && !row.authorized);
      },
      manualGrantSummary() {
        if (this.edits.manualApply !== 'direct') return '';
        return this.manualAccounts.filter(row => row.verified).map(row => row.display).join('、');
      },
      manualPauseReason() {
        if (this.prefs.manualApply !== 'direct') return '';
        const required = this.source.manualApplyRequiredFields ?? {roles:titles.roles,locations:titles.locations};
        if ('manualApplyPausedReason' in this.source && !this.edits.manualApply && !Object.keys(required).some(key => key in this.edits)) {
          return this.source.manualApplyPausedReason || '';
        }
        // Preview unsaved edits only. Saved state comes from the same policy as dispatch.
        const missing = Object.keys(required).filter(key => !this.tagValues(key).length).map(key => required[key]);
        return missing.length ? '缺少' + missing.join('和') : '';
      },
      manualChangeNotice() {
        if (this.prefs.manualApply !== 'direct' || this.edits.manualApply || !this.manualAccounts.some(a => a.authorized)) return '';
        if (this.manualPauseReason) {
          return this.source.manualApplyPausedReason || !this.dirty ? '' : '保存后会暂停手动搜岗直投，' + this.manualPauseReason + '。';
        }
        if (this.source.manualApplyPausedReason) return '保存后会恢复已授权账号的手动搜岗直投。';
        const resumed = this.manualAccounts.filter(a => a.authorized && !this.source.preferences.platforms.includes(a.platform));
        return resumed.length ? '保存后会恢复手动搜岗直投　' + resumed.map(a => a.display).join('、') : '';
      },
      manualApplySummary() {
        if (this.manualPauseReason) return '直投暂停 · ' + this.manualPauseReason;
        if (this.prefs.manualApply === 'direct' && !this.manualGrantSummary && !this.manualAccounts.some(a => a.authorized)) {
          return '直投暂停 · 暂无已授权账号';
        }
        return manualApplyModes[this.prefs.manualApply];
      },
      manualApplyOverview() {
        if (this.prefs.manualApply !== 'direct') return this.manualApplySummary;
        return [this.manualApplySummary, ...this.manualAccounts.map(row => row.display + '（' + this.manualAccountStatus(row) + '）')].join('\n');
      },
      overviewSections() {
        if (!this.source) return [];
        const p = this.prefs;
        const list = (values, empty = '未设置') => values.length ? values.join('、') : empty;
        const labels = this.source.workScheduleLabels;
        const allowed = p.allowReviewCategories ?? [];
        const companySize = this.sizeUnrestricted ? '人数不限' :
          (this.source.companySizeBands.filter(band => this.sizeSelected.includes(band.id)).map(band => band.label).join('、') || this.legacySizeLabel)
          + (p.companySize.mode === 'prefer' ? '（优先）' : '（必须）');
        const companyList = Object.entries(this.companyModes).map(([mode,label]) => {
          const names = p.companies.filter(row=>row.mode === mode && row.name.trim()).map(row=>row.name);
          return names.length ? label + ' ' + names.join('、') : '';
        }).filter(Boolean).join('\n') || '无';
        const schedules = list(p.schedule.accepted.map(id=>labels[id]),'不限') +
          (p.schedule.preferred ? '（'+labels[p.schedule.preferred]+'优先）' : '');
        const reviewRule = allowed.length ? this.reviewAllowanceSummary + '不明确可投 · 其余先核实'
          + (p.companySize?.mode === 'require' && allowed.includes('公司条件') ? '\n公司人数范围仅部分符合时仍须先核实' : '') : '全部先核实';
        const followRule = p.maxFollowups === 0 ? '暂停跟进（间隔 '+p.followupDays+' 天）' : '至少间隔 '+p.followupDays+' 天，最多 '+p.maxFollowups+' 次';
        return [
          { title:'岗位与待遇', key:'basics', fields:[['岗位方向',list(this.tagValues('roles'))],['工作地点',list(this.tagValues('locations'))],
            ['岗位月薪下限',this.salarySummary],['可投学历',this.degrees[p.educationMax] || '未设置'],
            ['作息',schedules],['求职平台',list(p.platforms.map(id=>this.platforms[id] || id))]] },
          { title:'公司与筛选', key:'companies', fields:[['公司规模',companySize],['公司名单',companyList],
            ['必须条件',p.required.filter(s=>s.trim()).join('\n') || '无'],['优先条件',p.preferred.filter(s=>s.trim()).join('\n') || '无'],
            ['手动搜岗后',this.manualApplyOverview,'manualApply'],['条件不明确',reviewRule,'allowReview']] },
          { title:'距离与区域', key:'distance', fields:[['住址',this.source.homeLabel || '未设置'],['通勤距离',this.distanceSummary],
            ['距离未知时',({review:'有上限时待核实',keep:'保留候选',exclude:'排除岗位'})[p.unknownDistance]],
            ['优先区域',list(this.tagValues('preferredAreas'),'无')],['排除区域',list(this.tagValues('excludedAreas'),'无')]] },
          { title:'招呼与跟进', key:'greetings', fields:[['招呼类型',this.greetingStyle?.label || '未设置'],...(p.greeting.style==='custom'?[['自定义文案',p.greeting.template || '待填写']]:[]),
            ['跟进规则',followRule]] },
        ];
      },
    },
    watch: {
      async active(visible) {
        if (visible && this.dirty && this.source) {
          // A map edit may have happened while a draft was open.
          try {
            this.source.homeLabel = (await request(null,'/preferences')).homeLabel;
            this.schedulePreview();
          } catch { this.error = '住址暂时无法刷新，修改仍在本页。'; }
        }
      },
      screeningInput() { this.schedulePreview(); },
      dirty(value) {
        this.$emit('draft',value);
        if (!value && this.externalUpdate) this.syncSaved().catch(error=>{this.error=error.message;});
      },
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
        this.externalUpdate = false;
        this.source = profile;
        this.fillPreferences(profile.preferences);
        this.error = '';
        this.notice = '';
        this.conflicts = [];
        this.schedulePreview();
      },
      fillPreferences(preferences) {
        this.prefs = editorPrefs(clone(preferences));
        this.reauthorizeManualApply = false;
        const { monthlyMinCny: min, monthlyMaxCny: max } = this.prefs;
        this.salaryMode = min > 0 || max > 0 ? 'range' : min === 0 ? 'any' : 'unset';
        this.prefs.monthlyMinCny = min > 0 ? min : '';
        this.prefs.monthlyMaxCny = max ?? '';
        this.pending = {};
      },
      toggleSizeBand(id) {
        const selected = new Set(this.sizeSelected);
        if (selected.has(id)) selected.delete(id);
        else selected.add(id);
        const bands = this.source.companySizeBands.filter(band => selected.has(band.id)).map(band => band.id);
        this.prefs.companySize = bands.length ? { mode: this.prefs.companySize?.mode === 'prefer' ? 'prefer' : 'require', bands }
          : { mode: 'any' };
      },
      chooseUnrestricted(event) {
        event.target.checked = true;
        this.prefs.companySize = { mode: 'any' };
      },
      preferenceChanges() {
        const changes = clone(this.edits);
        for (const key of ['required','preferred']) if (changes[key]) changes[key] = changes[key].filter(s => s.trim());
        return changes;
      },
      schedulePreview() {
        clearTimeout(this.previewTimer);
        const seq = ++this.previewSeq;
        if (this.overviewMode) {
          this.previewing = false;
          return;
        }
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
        const { followupDays, maxFollowups, greeting, manualApply } = this.prefs;
        this.fillPreferences({ ...this.source.preferences, followupDays, maxFollowups, greeting, manualApply });
        this.notice = '已退出本次试算，正在显示已保存的条件。';
      },
      async syncSaved() {
        if (this.saving || this.loading) return false;
        const source = this.source;
        const profile = await request(null,'/preferences');
        if (this.saving || this.loading || source!==this.source) return false;
        const changed = !source || different(source.versions,profile.versions) || source.homeLabel!==profile.homeLabel;
        if (!changed) {
          this.externalUpdate=false;
          this.schedulePreview();
        } else if (this.dirty) {
          this.externalUpdate=true;
          this.schedulePreview();
        } else this.fill(profile);
      },
      async load() {
        if (this.dirty && !window.confirm('重新读取会丢弃本页未保存的修改，确定继续吗？')) return;
        this.loading = true;
        this.error = '';
        try {
          const profile = await request(null,'/preferences');
          this.overviewMode = !['#preferences-edit','#greetings','#companies'].includes(location.hash);
          this.fill(profile);
          if (['#greetings','#companies'].includes(location.hash)) this.openPreferenceSection(location.hash.slice(1));
        }
        catch (error) { this.error = error.message || '读取失败，请检查本地看板是否正在运行。'; }
        finally { this.loading = false; }
      },
      openPreferenceSection(key, block = 'start') {
        this.setOverview(false);
        this.$nextTick(() => {
          const field = this.$refs[key];
          const target = field?.closest('details');
          for (const section of this.$refs.editor?.querySelectorAll('.preferences > details') ?? []) section.open = section === target;
          field?.scrollIntoView({ block });
        });
      },
      setOverview(visible) {
        this.overviewMode = visible;
        if (this.active && this.connected && ['#preferences','#preferences-overview','#preferences-edit','#greetings','#companies'].includes(location.hash)) {
          history.replaceState(null,'',visible?'#preferences':'#preferences-edit');
        }
        if (this.source) this.schedulePreview();
        if (visible) window.scrollTo(0,0);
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
      changeReviewAllowance() {
        this.prefs.allowReviewCategories = this.source.allowedReviewCategoryLabels.filter(label => this.prefs.allowReviewCategories.includes(label));
      },
      manualAccountStatus(row) {
        if (!row.verified) return '账号未核实，暂不投递';
        if (row.authorized) return '已授权';
        return this.manualGrantSummary ? '保存后授权' : '未授权，暂不投递';
      },
      insertGreeting(field) {
        const box=this.$refs.greetingText;
        const token='{'+field+'}';
        if (box.value.length + token.length - (box.selectionEnd-box.selectionStart) > 500) return;
        box.setRangeText(token,box.selectionStart,box.selectionEnd,'end');
        this.prefs.greeting.template=box.value;
        box.focus();
      },
      invalid(preferencesOnly = false) {
        const p = this.prefs;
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
        if (p.companies.some(row => !row.name.trim())) return ['companies','请填写公司名，或移除空白行。'];
        if (!preferencesOnly && this.edits.manualApply === 'direct' && !this.manualGrantSummary) {
          return ['manualApply','请先核实至少一个已选求职平台的账号，再开启直接投递。'];
        }
        if (!preferencesOnly && this.edits.manualApply === 'direct' && this.manualPauseReason) {
          return ['basics',this.manualPauseReason + '，请补全后再开启直接投递。'];
        }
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
          this.openPreferenceSection(key,'center');
          return;
        }
        if (!this.dirty) return;
        return this.save();
      },
      async save() {
        if (this.saving) return;
        const changes = this.preferenceChanges();
        const payload = { preferences: changes, versions: this.source.versions };
        this.saving = true;
        try {
          this.fill(await request(payload,'/preferences'));
          this.notice = '已保存求职偏好。';
          this.setOverview(true);
          this.$emit('saved');
        } catch (error) {
          this.conflicts = error.conflicts || [];
          this.error = error.message || '未保存，请检查本地看板连接。';
        } finally { this.saving = false; }
      },
    },
    template: `
      <section class="profile-page" aria-label="求职偏好">
        <div class="profile-top">
          <div class="page-heading">
            <div><h1>求职偏好</h1><p>{{ dirty ? '有未保存的修改' : overviewMode ? '当前用于找岗位、投递和跟进的偏好' : '调整条件时实时试算本地岗位' }}</p></div>
            <div v-if="connected" class="profile-actions">
              <button type="button" class="button" v-if="dirty" :disabled="saving || loading" @click="reset">撤销修改</button>
              <button type="button" class="button" v-if="(!loading && !source) || (overviewMode && !dirty && source) || conflicts.length" :disabled="saving || loading" @click="load">重新读取</button>
              <button v-if="source" type="button" class="button" :class="{primary:overviewMode && !dirty}" :disabled="saving || loading" @click="setOverview(!overviewMode)">{{ overviewMode ? '修改偏好' : '查看总览' }}</button>
              <button type="button" class="button primary" v-if="source && (!overviewMode || dirty)" :disabled="saving || loading || !dirty" @click="review">{{ saving ? '正在保存…' : manualGrantSummary ? '保存并授权投递' : '保存偏好' }}</button>
            </div>
          </div>
          <p class="status-line" v-if="!connected">请运行「打开投递看板」后再查看或编辑档案。离线快照不包含偏好。</p>
          <p class="status-line" v-else-if="loading" role="status">正在读取本地档案…</p>
          <p class="status-line error" v-else-if="error" role="alert">{{ error }}
            <template v-if="conflicts.length">发生冲突的项目为{{ conflicts.map(k => titles[k]).join('、') }}。请保留需要的草稿，再重新读取。</template>
          </p>
          <p class="profile-saved" role="status" v-else-if="notice">{{ notice }}</p>
          <p v-if="externalUpdate" role="status" class="status-line">其他窗口已更新偏好，已保留当前草稿。保存时会检查冲突。
            <button class="profile-link" @click="load">重新读取</button>
          </p>
          <p v-if="manualGrantSummary && !manualPauseReason" class="profile-saved manual-grant" role="status">保存后可直接投递的账号　{{ manualGrantSummary }}</p>
          <p v-else-if="manualChangeNotice" class="status-line" role="status">{{ manualChangeNotice }}</p>
        </div>

        <section v-if="source && overviewMode" class="preference-overview" aria-label="偏好总览">
          <div class="preference-overview-grid">
            <section v-for="group in overviewSections" :key="group.title" class="panel preference-overview-card">
              <header><h2>{{ group.title }}</h2><button type="button" class="profile-link" :aria-label="'修改'+group.title" @click="openPreferenceSection(group.key)">修改</button></header>
              <dl><div v-for="[label,value,editKey] in group.fields" :key="label"><dt>{{ label }}</dt><dd :class="{'pref-value-empty':value==='无'||value==='未设置','pref-value-emphasis':label==='岗位月薪下限'}">{{ value }} <button v-if="editKey" type="button" class="profile-link pref-inline-edit" :aria-label="editKey==='manualApply' ? '修改手动搜岗后的投递规则' : '修改'+label+'时的投递规则'" @click="openPreferenceSection(editKey)">修改规则</button></dd></div></dl>
            </section>
          </div>
        </section>

        <fieldset class="profile-layout" ref="editor" v-if="source" v-show="!overviewMode" :disabled="saving || loading">
          <div class="panel preferences">
            <details open ref="basics">
              <summary>岗位与待遇<span>{{ salarySummary }}</span></summary>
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
                      <label v-for="(name,id) in platforms" :key="id"><input type="checkbox" :value="id" v-model="prefs.platforms" @change="reauthorizeManualApply=false">{{ name }}</label>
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
                  <p v-if="salaryMode === 'range'" id="salary-help" class="profile-help">单位为元/月，至少填一项。岗位月薪下限须在所设范围内，含边界。</p>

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
              </div>
            </details>
            <details ref="companies">
              <summary>公司与筛选<span>{{ companySummary }}</span></summary>
              <div class="pref-fields">
                <section class="pref-section">
                  <fieldset class="platform-picks schedule-picks size-picks">
                    <legend>公司规模（可多选）</legend>
                    <label><input type="checkbox" :checked="sizeUnrestricted" @change="chooseUnrestricted">不限</label>
                    <label v-for="band in source.companySizeBands" :key="band.id">
                      <input type="checkbox" :checked="sizeSelected.includes(band.id)" @change="toggleSizeBand(band.id)">{{ band.label }}
                    </label>
                  </fieldset>
                  <p v-if="legacySizeLabel" class="profile-help">当前已保存 {{ legacySizeLabel }}，选择上方区间即可修改。</p>
                  <label class="pref-inline" v-if="!sizeUnrestricted">筛选方式
                    <select v-model="prefs.companySize.mode" aria-label="公司规模筛选方式"><option value="require">只看所选规模</option><option value="prefer">所选规模优先</option></select>
                  </label>
                  <p class="profile-help" v-if="prefs.companySize?.mode === 'require'">公司人数范围与所选规模仅部分重合时，列为待核实，不直接投递。</p>
                  <div class="profile-subhead">
                    <h3>公司名单</h3>
                    <button class="profile-link" type="button" @click="addLine(prefs.companies,'companyRows',{name:'',mode:'prefer'})">＋ 添加公司</button>
                  </div>
                  <div class="company-line" v-for="(company,i) in prefs.companies" :key="i">
                    <input ref="companyRows" :aria-label="'公司名称 ' + (i+1)" type="text" placeholder="公司名称" v-model="company.name">
                    <select :aria-label="'公司偏好 ' + (i+1)" v-model="company.mode">
                      <option v-for="(name,id) in companyModes" :key="id" :value="id">{{ name }}</option>
                    </select>
                    <button class="icon-action remove" :aria-label="'移除公司 ' + (i+1)" type="button" @click="prefs.companies.splice(i,1)">×</button>
                  </div>
                  <p class="profile-help">按公司名称或已核实的全称匹配。</p>
                </section>
                <section class="pref-section" v-for="key in ['required','preferred']" :key="key">
                  <div class="profile-subhead"><h3>{{ titles[key] }}</h3>
                    <button class="profile-link" type="button" @click="addLine(prefs[key],key)">＋ 添加{{ titles[key] }}</button>
                  </div>
                  <div v-for="(value,i) in prefs[key]" :key="i" class="fact-line">
                    <textarea :ref="key" rows="2" :aria-label="titles[key] + ' ' + (i + 1)" v-model="prefs[key][i]" :placeholder="key === 'required' ? '例如 不接受外包' : '例如 自研产品优先'"></textarea>
                    <button type="button" class="icon-action remove" :aria-label="'移除' + titles[key] + (i + 1)" @click="prefs[key].splice(i,1)">×</button>
                  </div>
                </section>
              </div>
            </details>
            <details ref="manualApply">
              <summary>手动搜岗后<span>{{ manualApplySummary }}</span></summary>
              <div class="pref-fields">
                <fieldset class="platform-picks schedule-picks" aria-label="手动搜岗后的投递方式">
                  <label v-for="(name,id) in manualApplyModes" :key="id">
                    <input type="radio" name="manual-apply" v-model="prefs.manualApply" :value="id" @change="reauthorizeManualApply=false">{{ name }}
                  </label>
                </fieldset>
                <p class="profile-help" v-if="prefs.manualApply==='skip'">找岗时只列候选。你可以在对话中指定本次要投的岗位。</p>
                <template v-else>
                  <div v-if="manualPauseReason">
                    <button type="button" class="profile-link" @click="openPreferenceSection('basics')">补全岗位方向和工作地点</button>
                  </div>
                  <p class="profile-help">你主动让助手找岗时，只投符合已保存偏好、与简历中高匹配的岗位。未知条件须全部在下方规则中获准。</p>
                  <p class="profile-help">仅授权已核实账号的普通正式投递。首次开聊、额外信息授权需另行确认。定时计划单独设置。</p>
                  <ul v-if="manualAccounts.length" class="manual-accounts" aria-label="直接投递账号">
                    <li v-for="row in manualAccounts" :key="row.platform"><span>{{row.display}}</span><small>{{manualAccountStatus(row)}}</small></li>
                  </ul>
                  <p class="profile-help" v-if="!manualAccounts.some(row=>row.verified)">请先核实至少一个已选求职平台的账号，再开启直接投递。</p>
                  <div class="platform-picks" v-else-if="source.preferences.manualApply==='direct' && pendingAccounts.length">
                    <label><input type="checkbox" v-model="reauthorizeManualApply">保存时授权以上已核实的新账号直接投递</label>
                  </div>
                </template>
              </div>
            </details>
            <details ref="allowReview">
              <summary>条件不明确时投递<span>{{ prefs.allowReviewCategories.length ? '允许 ' + prefs.allowReviewCategories.length + ' 类' : '全部先核实' }}</span></summary>
              <div class="pref-fields">
                <p class="profile-help">一个岗位的所有未知条件都需选中。勾选只调整筛选范围，直投需在「手动搜岗后」开启。</p>
                <div class="review-picks" role="group" aria-label="允许投递的待核实条件">
                  <label v-for="label in source.allowedReviewCategoryLabels" :key="label" class="review-pick">
                    <input type="checkbox" v-model="prefs.allowReviewCategories" :value="label" @change="changeReviewAllowance">
                    <span><strong>{{label}}</strong><small>{{reviewHints[label]}}</small></span>
                  </label>
                </div>
                <div class="review-pick-actions"><button class="profile-link" type="button" @click="prefs.allowReviewCategories=source.allowedReviewCategoryLabels.filter(label=>['作息','公司条件'].includes(label))">推荐选择（作息、公司条件）</button><button class="profile-link" type="button" @click="prefs.allowReviewCategories=[...source.allowedReviewCategoryLabels]">全选</button><button class="profile-link" type="button" @click="prefs.allowReviewCategories=[]">清空</button></div>
                <p class="profile-help" v-if="prefs.companySize?.mode === 'require'">即使勾选「公司条件」，公司人数范围仅部分符合时仍须先核实。</p>
                <p class="profile-help">明确不符合的岗位会被排除。历史投递状态须核实平台回执。</p>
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
                <p class="profile-help">按直线距离计算，留空表示不限。距离待核实时，按「条件不明确时投递」的选择处理。</p>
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
          </div>
          <aside class="pref-side">
            <div class="panel pref-counts" aria-label="筛选结果">
              <h2>本地岗位初筛</h2>
              <div aria-live="polite">
                <p v-if="previewError">{{ previewError }}</p>
                <p v-else-if="previewing || !preview">正在试算…</p>
                <p v-else-if="!prefs.platforms.length">请先选择求职平台。</p>
                <p v-else-if="!jobs.length">收录岗位后自动显示试算结果。</p>
                <template v-else>
                  <p class="trial-total">{{ trialChanged ? '调整后' : '已保存条件' }} · 共 {{ preview.after.total }} 个岗位</p>
                  <dl class="trial-stats">
                    <div class="trial-stat-primary"><dt>通过初筛 <small>未跟踪 {{ preview.after.untracked }}</small></dt><dd><template v-if="trialChanged && preview.before.eligible !== preview.after.eligible"><small>{{ preview.before.eligible }} → </small></template>{{ preview.after.eligible }}</dd></div>
                    <div><dt>待核实 <small>允许投递 {{ preview.after.reviewAllowed }}（未跟踪 {{ preview.after.reviewAllowedUntracked }}）</small></dt><dd>{{ preview.after.review }}</dd></div>
                    <div><dt>已排除</dt><dd>{{ preview.after.excluded }}</dd></div>
                  </dl>
                  <p class="profile-help" v-if="!preview.after.eligible && preview.exclusions?.length">主要排除原因 {{ preview.exclusions.slice(0,2).map(item => item.reason + ' ' + item.count + ' 个').join('、') }}</p>
                </template>
              </div>
              <button v-if="jobs.length" type="button" :disabled="previewing || !preview || !!previewError || !prefs.platforms.length || saving"
                class="button" @click="$refs.trial.showModal()">查看筛选结果</button>
            </div>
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
      </section>
    `,
  };
})();
