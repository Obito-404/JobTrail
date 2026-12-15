(() => {
  'use strict';
  const stages = { waiting: '待 HR 回复', talking: '沟通中', interview: '面试邀约', rejected: '明确拒绝', unknown: '进展待核实' };
  const actions = { apply: '正式投递', resume_sent: '会话发简历', contact: '主动开聊', message: '发消息' };
  const results = { verified: '已确认', pending: '提交待核实', failed: '未成功' };
  const fallbackPlatforms = { '51job': '前程无忧', boss: 'BOSS 直聘', liepin: '猎聘', zhaopin: '智联招聘' };
  const defaults = { savedJobs: 0, records: [], events: [], workplaceJobs: [], latest: {}, platformStats: {} };
  const filters = () => ({ query: '', platform: '', city: '', stage: '', kind: '', result: '', order: 'recent' });
  const number = new Intl.NumberFormat('zh-CN');
  const wall = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', dateStyle: 'short', timeStyle: 'short' });
  const hasResume = record => Boolean(record.applied || record.resumeSent);
  const contactOnly = record => record.contacted && !hasResume(record);
  const requestedView = () => ['profile','analysis','nearby'].includes(location.hash?.slice(1))
    ? location.hash.slice(1) : 'progress';

  Vue.createApp({
    data() {
      return {
        snapshot: { ...defaults, ...JSON.parse(document.getElementById('jobtrail-data').textContent) },
        connected: location.protocol !== 'file:', loadError: '',
        view: requestedView(), draftOpen: false, mode: 'records', filters: filters(), page: 0, pageSize: 20,
        stages, results, detailItem: null, detailMode: 'records',
        saving: false, recordNotice: '', dimension: 'platform', insightLimit: 12,
        dimensions: { platform: '平台', salary: '月薪下限', role: '岗位方向', area: '工作区域', copy: '招呼文案' },
        companyModes: { remove: '无偏好', prefer: '感兴趣，优先推荐', avoid: '不感兴趣，降低优先级', blocked: '加入黑名单' },
        matches: { high: '高度匹配', medium: '部分匹配', low: '匹配度低' },
        availability: { open: '在招', closed: '已下架', unknown: '在招情况待核实' },
      };
    },
    mounted() {
      window.addEventListener('hashchange', this.readView);
      this.reloadDashboard();
    },
    beforeUnmount() { window.removeEventListener('hashchange', this.readView); },
    computed: {
      workload() {
        const s = this.snapshot.summary;
        return s ? [
          ['reply', '来信待查看', s.awaitingReview], ['followup', '可跟进', s.followupReady],
          ['unknown', '进展待核实', s.unknown], ['missing', '缺少详情', s.missingDetail],
        ] : [];
      },
      breakdown() { return this.snapshot.effectiveness?.[this.dimension] ?? []; },
      overview() { return this.snapshot.effectiveness?.total; },
      platforms() {
        const entries = Object.entries(this.snapshot.platformStats);
        return entries.length ? Object.fromEntries(entries.map(([id, item]) => [id, item.name])) : fallbackPlatforms;
      },
      metrics() {
        const records = this.snapshot.records;
        return [
          { label: '已发简历', value: records.filter(hasResume).length },
          { label: '只开聊', value: records.filter(contactOnly).length },
          { label: '待 HR 回复', value: records.filter(row => row.stage === 'waiting').length },
          { label: '面试邀约', value: records.filter(row => row.stage === 'interview').length },
        ];
      },
      pendingCount() { return this.snapshot.events.filter(row => row.result === 'pending').length; },
      groups() {
        const groups = Object.entries(this.platforms).map(([id, name]) => ({
          id, name, records: this.snapshot.records.filter(row => row.platform === id),
        }));
        const largest = Math.max(1, ...groups.map(group => group.records.length));
        return groups.map(group => {
          const stats = this.snapshot.platformStats[group.id];
          const counts = stats?.stages ?? Object.fromEntries(Object.keys(stages).map(stage =>
            [stage, group.records.filter(row => row.stage === stage).length]));
          return {
            ...group, sent: stats?.resumesSent ?? group.records.filter(hasResume).length,
            saved: stats?.savedJobs ?? '—', checked: this.snapshot.latest[group.id],
            description: Object.entries(counts).filter(([,count]) => count).map(([stage,count]) => stages[stage] + ' ' + count).join(' · ') || '暂无进展',
            segments: Object.entries(counts).filter(([,count]) => count).map(([stage,count]) => ({ stage, width: count * 100 / largest })),
          };
        });
      },
      cities() {
        const all = [...this.snapshot.records, ...this.snapshot.events].map(row => row.city).filter(Boolean);
        return [...new Set(all)].sort((a,b) => a.localeCompare(b, 'zh-CN'));
      },
      kindOptions() {
        if (this.mode === 'events') return Object.entries(actions);
        return [
          ['sent', '已发简历'], ['contact_only', '只开聊'], ['conversation', '仅开聊或会话发简历'],
          ...Object.entries(actions).filter(([id]) => id !== 'message'),
        ];
      },
      rows() {
        const f = this.filters;
        const query = f.query.trim().toLocaleLowerCase();
        const items = this.snapshot[this.mode].filter(row => {
          if (f.platform && row.platform !== f.platform) return false;
          if (f.city && (row.city ?? '?') !== f.city) return false;
          if (query && ![row.company, row.title].join(' ').toLocaleLowerCase().includes(query)) return false;
          if (this.mode === 'events') return (!f.kind || row.kind === f.kind) && (!f.result || row.result === f.result);
          const checks = { read: row.read === true, reply: row.needsReply, followup: row.followupReady,
            missing: !row.hasDetail && row.availability !== 'closed', closed: row.availability === 'closed',
            stopped: row.stopped, blocked: row.companyMode === 'blocked' };
          if (f.stage && !(Object.hasOwn(checks, f.stage) ? checks[f.stage] : row.stage === f.stage)) return false;
          if (f.kind === 'sent') return hasResume(row);
          if (f.kind === 'contact_only') return contactOnly(row);
          if (f.kind === 'conversation') return !row.applied && (row.contacted || row.resumeSent);
          const flag = { apply: 'applied', resume_sent: 'resumeSent', contact: 'contacted' }[f.kind];
          return !flag || row[flag];
        });
        const direction = f.order === 'recent' ? -1 : 1;
        return items.sort((a,b) => {
          if (f.order === 'nearest') return (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity) || b.id - a.id;
          const [ad,at] = this.dates(a);
          const [bd,bt] = this.dates(b);
          if (!ad || !bd) return Number(!ad) - Number(!bd) || b.id - a.id;
          return direction * ad.localeCompare(bd) || Number(!at) - Number(!bt)
            || direction * ((at ?? '').localeCompare(bt ?? '') || a.id - b.id);
        });
      },
      pages() { return Math.max(1, Math.ceil(this.rows.length / this.pageSize)); },
      pageRows() { return this.rows.slice(this.page * this.pageSize, (this.page + 1) * this.pageSize); },
      eventsById() { return new Map(this.snapshot.events.map(event => [event.id, event])); },
      detailRecord() {
        return this.detailMode === 'records' ? this.detailItem : this.snapshot.records[this.detailItem?.record ?? -1];
      },
      detailEvents() {
        if (!this.detailItem) return [];
        if (this.detailMode === 'events') return [this.detailItem];
        return this.detailItem.events.map(id => this.eventsById.get(id)).filter(Boolean)
          .sort((a,b) => (b.date ?? '').localeCompare(a.date ?? '') || (b.at ?? '').localeCompare(a.at ?? '') || b.id - a.id);
      },
    },
    watch: { pages(pages) { this.page = Math.min(this.page, pages - 1); } },
    methods: {
      readView() { this.view = requestedView(); },
      chooseView(view) {
        this.view = view;
        if (this.connected) history.replaceState(null, '', view === 'progress' ? './' : '#' + view);
        window.scrollTo(0, 0);
      },
      async reloadDashboard() {
        if (!this.connected) return;
        try {
          const response = await fetch('./api/dashboard');
          if (!response.ok) throw new Error();
          this.snapshot = await response.json();
          this.loadError = '';
        } catch {
          this.loadError = '无法刷新看板数据，请重新启动看板后刷新。';
        }
      },
      rate(value) { return value == null ? '—' : (value * 100).toFixed(1) + '%'; },
      showWork(stage) {
        this.mode = 'records';
        this.filters = { ...filters(), stage: this.filters.stage === stage ? '' : stage };
        this.page = 0;
        this.$nextTick(() => this.$refs.records?.scrollIntoView({ block: 'start' }));
      },
      async changeRecord(changes) {
        const item = this.detailRecord;
        this.saving = true;
        this.recordNotice = '';
        try {
          const res = await fetch('./api/record', { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ key: item.key, company: item.company, ...changes }) });
          const snapshot = await res.json();
          if (!res.ok) throw new Error(snapshot.error);
          this.snapshot = snapshot;
          this.detailItem = this.detailMode === 'records' ? snapshot.records.find(row => row.key === item.key)
            : snapshot.events.find(row => row.id === this.detailItem.id);
          this.recordNotice = '已保存到本地，后续求职会沿用。';
        } catch (error) { this.recordNotice = error.message || '未能保存，请稍后重试。'; }
        finally { this.saving = false; }
      },
      number(value) { return number.format(value); },
      pretty(value) { return value ? wall.format(new Date(value)) : '日期未记录'; },
      formatDate(date, time) { return time ? this.pretty(time) : date ?? '日期未记录'; },
      eventKind(row) { return row.followup ? '发消息，跟进' : actions[row.kind] ?? row.kind; },
      contact(row) {
        return [row.applied && '正式投递', row.resumeSent && '会话发简历', row.contacted && '主动开聊'].filter(Boolean).join(' / ') || '暂无动作记录';
      },
      dates(row) { return this.mode === 'records' ? [row.lastDay,row.lastAt] : [row.date,row.at]; },
      when(row) { return this.formatDate(...this.dates(row)); },
      togglePlatform(id) { this.filters.platform = this.filters.platform === id ? '' : id; this.page = 0; },
      changePage(amount) { this.page = Math.max(0, Math.min(this.page + amount, this.pages - 1)); },
      chooseMode(mode) {
        if (mode === this.mode) return;
        this.mode = mode;
        Object.assign(this.filters, { kind: '', stage: '', result: '', order: 'recent' });
        this.page = 0;
      },
      showPending() { this.mode = 'events'; this.filters = { ...filters(), result: 'pending' }; this.page = 0; },
      clearFilters() { this.filters = filters(); this.page = 0; },
      async showDetail(row) {
        this.recordNotice = '';
        this.detailItem = row;
        this.detailMode = this.mode;
        await this.$nextTick();
        this.$refs.detailDialog.showModal();
      },
    },
  }).component('nearby-panel', window.JobTrailNearby).component('profile-panel', window.JobTrailProfile).mount('#app');
})();
