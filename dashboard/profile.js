(() => {
  'use strict';

  const clone = data => JSON.parse(JSON.stringify(data));
  const different = (a, b) => JSON.stringify(a) !== JSON.stringify(b);
  const degrees = { any: '不限', middle_school: '初中及以下', high_school: '高中及以下', associate: '大专及以下',
    bachelor: '本科及以下', master: '硕士及以下', doctorate: '博士及以下' };
  const companyModes = { prefer: '优先推荐', avoid: '降低推荐', blocked: '不再推荐' };
  const titles = { resume: '简历', locations: '工作地点', roles: '岗位方向', monthlyMinCny: '薪酬下限', monthlyMaxCny: '薪酬上限',
    schedule: '作息偏好', doubleWeekend: '作息偏好', platforms: '求职平台', educationMax: '学历门槛', companySize: '公司人数',
    required: '必须条件', preferred: '优先条件', maxDistanceKm: '最大距离', preferredDistanceKm: '优先距离',
    unknownDistance: '未知距离', preferredAreas: '优先区域', excludedAreas: '排除区域', companies: '公司推荐偏好',
    followupDays: '跟进间隔', maxFollowups: '跟进次数', greeting:'招呼文案' };
  const parseTags = text => text.split(/[,，、;；\n]/).map(s => s.trim()).filter(Boolean);
  const listFields = ['locations','roles','preferredAreas','excludedAreas'];

  async function request(data, path = '') {
    const headers = { 'X-JobTrail-Profile': '1' };
    const options = { headers, cache: 'no-store' };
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
        source: null, prefs: {}, pending: {}, salaryMode: 'unset',
        loading: false, saving: false, error: '', notice: '', conflicts: [],
        preview: null, previewError: '', previewTimer: null, previewSeq: 0, previewing: false,
        degrees, companyModes, titles,
        sections:{basics:'岗位条件',salary:'薪资与作息',companies:'公司偏好',conditions:'其他条件',distance:'距离与区域',greetings:'招呼文案',follow:'跟进规则'},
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
        for (const [key, value] of Object.entries(prefs)) {
          if (different(value, this.source.preferences[key])) changes[key] = value;
        }
        return changes;
      },
      dirty() { return Object.keys(this.edits).length > 0; },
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
        return range + ' · ' + this.prefs.companies.length + ' 家有推荐偏好';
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
        this.fillPreferences(profile.preferences);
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
      async load() {
        if (this.dirty && !window.confirm('重新读取会丢弃本页未保存的修改，确定继续吗？')) return;
        this.loading = true;
        this.error = '';
        try {
          this.fill(await request(null,'/preferences'));
          if (['#greetings','#companies'].includes(location.hash)) this.openPreferenceSection(location.hash.slice(1));
        }
        catch (error) { this.error = error.message || '读取失败，请检查本地看板是否正在运行。'; }
        finally { this.loading = false; }
      },
      openPreferenceSection(key, block = 'start') {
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
            <div><h1>求职偏好</h1><p>调整条件时可试算本地岗位，保存后用于后续求职。</p></div>
            <div v-if="connected" class="profile-actions">
              <span class="change-count" v-if="dirty">已改 {{ updateCount }} 项</span>
              <button type="button" class="button" v-if="dirty" :disabled="saving || loading" @click="reset">撤销修改</button>
              <button type="button" class="button" v-if="!dirty || conflicts.length" :disabled="saving || loading" @click="load">重新读取</button>
              <button type="button" class="button primary" :disabled="saving || loading || !dirty" @click="review">{{ saving ? '正在保存…' : trialChanged ? '保存为长期偏好' : '保存修改' }}</button>
            </div>
          </div>
          <p class="status-line" v-if="!connected">请运行「打开投递看板」后再查看或编辑档案。离线快照不包含偏好。</p>
          <p class="status-line" v-else-if="loading" role="status">正在读取本地档案…</p>
          <p class="status-line error" v-else-if="error" role="alert">{{ error }}
            <template v-if="conflicts.length">发生冲突的项目为{{ conflicts.map(k => titles[k]).join('、') }}。请保留需要的草稿，再重新读取。</template>
          </p>
          <p class="profile-saved" role="status" v-else-if="notice">{{ notice }}</p>
        </div>

        <fieldset class="profile-layout" v-if="source" :disabled="saving || loading">
          <div class="panel preferences">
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
                  <p v-if="salaryMode === 'range'" id="salary-help" class="profile-help">单位为元/月，至少填一项。岗位薪资与期望区间有交集即通过薪资筛选。</p>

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
          </div>
          <aside class="pref-side">
            <div class="panel pref-jump">
              <h2>偏好设置</h2>
              <button v-for="(item,key) in sections" type="button" :key="key" @click="openPreferenceSection(key)">
                {{item}} <span aria-hidden="true">›</span>
              </button>
            </div>
            <div class="panel pref-counts" aria-label="筛选结果">
              <h2>{{trialChanged?'试算结果':'岗位匹配'}}</h2>
            <p v-if="criteria" class="trial-criteria">
              <b>{{ criteria.label }}</b> {{ criteria.summary || '尚未设置' }}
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
            <button v-if="jobs.length" type="button" :disabled="previewing || !preview || !!previewError || !prefs.platforms.length || saving"
              class="button" @click="$refs.trial.showModal()">{{ trialChanged ? '仅本次筛选' : '查看岗位' }}</button>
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
