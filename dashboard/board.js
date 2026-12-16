(() => {
  'use strict';
  const stages = { waiting: '待 HR 回复', talking: '沟通中', interview: '面试邀约', rejected: '明确拒绝', unknown: '进展待核实' };
  const flags = {
    read: '已读未回', reply: '来信待查看', followup: '可跟进', missing: '缺少详情',
    closed: '已下架', stopped: '已停止跟进', blocked: '已屏蔽公司',
  };
  const recordActions = { sent: '已发简历', contact_only: '只开聊', other: '其他记录' };
  const actions = { apply: '正式投递', resume_sent: '会话发简历', contact: '主动开聊', message: '发消息' };
  const results = { verified: '已确认', pending: '提交待核实', failed: '未成功' };
  const fallbackPlatforms = { '51job': '前程无忧', boss: 'BOSS 直聘', liepin: '猎聘', zhaopin: '智联招聘' };
  const defaults = { savedJobs: 0, records: [], events: [], workplaceJobs: [], latest: {}, platformStats: {} };
  const filters = () => ({ query: '', platform: '', city: '', stage: '', flag: '', kind: '', result: '', order: 'recent' });
  const number = new Intl.NumberFormat('zh-CN');
  const wall = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', dateStyle: 'short', timeStyle: 'short' });
  const hasResume = record => Boolean(record.applied || record.resumeSent);
  const contactOnly = record => record.contacted && !hasResume(record);
  // A record can have several confirmed actions. Use one category for the list and keep each event in the history.
  const actionGroup = row => hasResume(row) ? 'sent' : row.contacted ? 'contact_only' : 'other';
  const marked = (row, flag) => {
    switch (flag) {
      case 'read': return row.read === true;
      case 'reply': return row.needsReply;
      case 'followup': return row.followupReady;
      case 'missing': return !row.hasDetail && row.availability !== 'closed';
      case 'closed': return row.availability === 'closed';
      case 'stopped': return row.stopped;
      case 'blocked': return row.companyMode === 'blocked';
      default: return false;
    }
  };
  const requestedView = () => location.hash === '#greetings' ? 'profile' : ['profile','analysis','nearby','jobs','records'].includes(location.hash?.slice(1))
    ? location.hash.slice(1) : 'progress';

  const navigation = {
    progress: ['总览', 'layout-dashboard'], records: ['投递明细', 'list-filter'], jobs: ['选岗位', 'briefcase-business'],
    nearby: ['离家最近', 'map-pin'], analysis: ['效果分析', 'chart-no-axes-combined'], profile: ['简历与偏好', 'user-round'],
  };
  // Daily totals use the platform action day in China. Import time can be months later.
  function activity(snapshot, days) {
    const today = snapshot.summary?.day || wall.format(new Date(snapshot.generatedAt || Date.now())).slice(0, 10);
    const end = Date.parse(today);
    const counts = new Map();
    for (const event of snapshot.events) {
      if (!event.date || event.result !== 'verified' || !['apply','resume_sent'].includes(event.kind)) continue;
      counts.set(event.date, (counts.get(event.date) || 0) + 1);
    }
    const points = Array.from({ length: days }, (_, index) => {
      const date = new Date(end - (days - index - 1) * 86400000).toISOString().slice(0, 10);
      return { date, count: counts.get(date) || 0, label: date.slice(5).replace('-', '/'), x: index * 100 / (days - 1) };
    });
    const maximum = Math.max(1, ...points.map(point => point.count));
    const scale = 10 ** Math.floor(Math.log10(maximum / 4));
    const step = Math.max(1, Math.ceil(maximum / 4 / scale) * scale);
    const ticks = [4, 3, 2, 1, 0].map(n => n * step);
    // Horizontal tangents keep the curve between adjacent samples, including zero days.
    let path = '';
    for (const [i, point] of points.entries()) {
      point.y = 100 - point.count * 100 / ticks[0];
      if (!i) path = 'M0,' + point.y;
      else {
        const previous = points[i - 1];
        const control = (point.x - previous.x) * .4;
        path += ' C' + (previous.x + control) + ',' + previous.y + ' ' + (point.x - control) + ',' + point.y
          + ' ' + point.x + ',' + point.y;
      }
    }
    const labels = Array.from({length: 7}, (_, i) => points[Math.round(i * (days - 1) / 6)]);
    return { points, labels, path, ticks, total: points.reduce((n, point) => n + point.count, 0) };
  }

  Vue.createApp({
    data() {
      return {
        snapshot: { ...defaults, ...JSON.parse(document.getElementById('jobtrail-data').textContent) },
        connected: location.protocol !== 'file:', loadError: '', refreshing: false, menuOpen: false, mobilePane: 'agenda',
        navigation, period: 14, pointIndex: null, spotlightPlatform: '',
        view: requestedView(), draftOpen: false, mode: 'records', filters: filters(), page: 0, pageSize: 20,
        stages, flags, results, moreFilters: false, detailItem: null, detailMode: 'records',
        saving: false, recordNotice: '', dimension: 'platform', insightLimit: 12, insightOrder: 'count',
        task: '', jobScope: 'eligible', listingNotice: '', initialPane: 'resume',
        dimensions: { platform: '平台', salary: '月薪下限', role: '岗位方向', area: '工作区域', copy: '招呼文案' },
        companyModes: { remove: '无偏好', prefer: '感兴趣，优先推荐', avoid: '不感兴趣，降低优先级', blocked: '加入黑名单' },
        matches: { high: '高度匹配', medium: '部分匹配', low: '匹配度低' },
        availability: { open: '在招', closed: '已下架', unknown: '在招情况待核实' },
      };
    },
    mounted() {
      window.addEventListener('hashchange', this.readView);
      this.reloadDashboard();
      if (location.hash === '#chats') this.$refs.chats?.open();
    },
    beforeUnmount() { window.removeEventListener('hashchange', this.readView); },
    computed: {
      trend() { return activity(this.snapshot, this.period); },
      point() { return this.trend.points[this.pointIndex] || this.trend.points.at(-1); },
      localStamp() { return this.snapshot.generatedAt ? this.pretty(this.snapshot.generatedAt) : ''; },
      ringFocus() { return this.groups.find(group => group.id === this.spotlightPlatform); },
      loading() { return this.connected && !this.snapshot.generatedAt && !this.loadError; },
      tasks() {
        const s = this.snapshot.summary;
        return s ? [
          ['reply', 'HR 来信', s.awaitingReview], ['interview', '面试邀约', s.interviews],
          ['followup', '可跟进', s.followupReady], ['matches', '今日新匹配', s.newMatched],
        ] : [];
      },
      activeTask() { return this.task || this.tasks.find(item => item[2])?.[0] || 'matches'; },
      taskRows() {
        if (this.activeTask === 'matches') return this.snapshot.workplaceJobs.filter(job => job.newMatched);
        const key = { reply: 'lastInboundAt', interview: 'stageAt', followup: 'sentAt' }[this.activeTask];
        const direction = this.activeTask === 'followup' ? 1 : -1;
        return this.snapshot.records.filter(row => this.activeTask === 'reply' ? row.needsReply
          : this.activeTask === 'followup' ? row.followupReady : row.stage === 'interview')
          .sort((a,b) => direction * (a[key] ?? '').localeCompare(b[key] ?? ''));
      },
      missingSetup() {
        return this.snapshot.setup && !this.snapshot.setup.resume ? ['简历', ...this.missingPreferences] : this.missingPreferences;
      },
      missingPreferences() {
        const labels = { locations:'工作地点', roles:'岗位方向', salary:'最低月薪', platforms:'求职平台' };
        return Object.keys(labels).filter(id => this.snapshot.setup?.[id] === false).map(id => labels[id]);
      },
      gettingStarted() {
        const s = this.snapshot;
        return this.connected && s.setup && !s.savedJobs && !s.records.length && !s.events.length && !s.summary?.unlinkedReview;
      },
      breakdown() {
        const rows = this.snapshot.effectiveness?.[this.dimension] ?? [];
        const key = this.insightOrder;
        return [...rows].sort((a,b) => (b[key] ?? -1) - (a[key] ?? -1) || b.count - a.count);
      },
      overview() { return this.snapshot.effectiveness?.total; },
      platforms() {
        const entries = Object.entries(this.snapshot.platformStats);
        return entries.length ? Object.fromEntries(entries.map(([id, item]) => [id, item.name])) : fallbackPlatforms;
      },
      metrics() {
        const records = this.snapshot.records;
        return [
          { label: '已发简历', icon: 'send', kind: 'sent', value: records.filter(hasResume).length },
          { label: '只开聊', icon: 'message-circle', kind: 'contact_only', value: records.filter(contactOnly).length },
          { label: '待 HR 回复', icon: 'clock-3', stage: 'waiting', value: records.filter(row => row.stage === 'waiting').length },
          { label: '面试邀约', icon: 'calendar-check', stage: 'interview', value: records.filter(row => row.stage === 'interview').length },
        ];
      },
      pendingCount() { return this.snapshot.events.filter(row => row.result === 'pending').length; },
      groups() {
        const groups = Object.entries(this.platforms).map(([id, name]) => ({
          id, name, records: this.snapshot.records.filter(row => row.platform === id),
        }));
        const total = Math.max(1, this.snapshot.records.length);
        let offset = 0;
        return groups.sort((a,b) => b.records.length - a.records.length).map(group => {
          const portion = group.records.length * 100 / total;
          const start = offset;
          offset += portion;
          const stats = this.snapshot.platformStats[group.id];
          const counts = stats?.stages ?? Object.fromEntries(Object.keys(stages).map(stage =>
            [stage, group.records.filter(row => row.stage === stage).length]));
          return {
            ...group, start, portion, arc: portion === 100 ? 100 : Math.max(portion - .85, portion * .6),
            sent: stats?.resumesSent ?? group.records.filter(hasResume).length,
            saved: stats?.savedJobs ?? '—', checked: this.snapshot.latest[group.id],
            description: Object.entries(counts).filter(([,count]) => count).map(([stage,count]) => stages[stage] + ' ' + count).join(' · ') || '暂无进展',
          };
        });
      },
      cities() {
        const all = [...this.snapshot.records, ...this.snapshot.events].map(row => row.city).filter(Boolean);
        return [...new Set(all)].sort((a,b) => a.localeCompare(b, 'zh-CN'));
      },
      kindOptions() { return Object.entries(this.mode === 'events' ? actions : recordActions); },
      rows() {
        const f = this.filters;
        const query = f.query.trim().toLocaleLowerCase();
        const items = this.snapshot[this.mode].filter(row => {
          if (f.platform && row.platform !== f.platform) return false;
          if (f.city && (row.city ?? '?') !== f.city) return false;
          if (query && ![row.company, row.title].join(' ').toLocaleLowerCase().includes(query)) return false;
          if (this.mode === 'events') return (!f.kind || row.kind === f.kind) && (!f.result || row.result === f.result);
          if (f.stage && (row.stage || 'unknown') !== f.stage) return false;
          if (f.flag && !marked(row, f.flag)) return false;
          return !f.kind || actionGroup(row) === f.kind;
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
      detailListing() {
        const row = this.detailRecord;
        return row?.listingId && this.snapshot.workplaceJobs.find(job =>
          job.platform === row.platform && job.id === row.listingId);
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
      inspectDate(event) {
        if (event.pointerType !== 'mouse') return;
        const fraction = Math.max(0, Math.min(1, event.offsetX / event.target.clientWidth));
        this.pointIndex = Math.round(fraction * (this.period - 1));
      },
      leaveChart(event) {
        if (event.pointerType === 'mouse' && !event.target.matches(':focus-visible')) this.pointIndex = null;
      },
      async initMotion() {
        if (!this.connected) return;
        const root = this.$refs.hero;
        try {
          const motion = await import('./assets/motion/motion.js');
          if (!root?.isConnected) return;
          if (!root.classList.contains('is-entered') && !root.classList.contains('is-entering')) motion.refresh();
          const moments = await import('./assets/moments/moments.js');
          if (root.isConnected) await moments.mountAll(root);
        } catch {
          document.documentElement.classList.add('m-enter-done', 'mo-safe');
        }
      },
      async releaseMotion() {
        const root = this.$refs.hero;
        if (this.connected && root) {
          const moments = await import('./assets/moments/moments.js').catch(() => null);
          moments?.unmountAll(root);
        }
      },
      async toggleMenu() {
        this.menuOpen = !this.menuOpen;
        if (this.menuOpen) {
          await this.$nextTick();
          document.querySelector('#navigation button')?.focus();
        }
      },
      closeMenu() {
        if (!this.menuOpen) return;
        this.menuOpen = false;
        this.$refs.menuToggle?.focus();
      },
      readView() {
        this.menuOpen = false;
        if (location.hash === '#top') return;
        this.view = requestedView();
        if (location.hash === '#chats') this.$refs.chats?.open();
        else {
          this.$refs.chats?.close();
          if (location.hash === '#greetings') this.$refs.profile?.showGreetings();
        }
      },
      chooseView(view, scope = 'eligible') {
        this.closeMenu();
        this.listingNotice = '';
        if (view === 'jobs') this.jobScope = scope;
        if (view === 'profile') {
          this.initialPane = scope === 'preferences' ? 'preferences' : 'resume';
          if (this.$refs.profile) this.$refs.profile.focusPane = this.initialPane;
        }
        this.view = view;
        this.spotlightPlatform = '';
        if (this.connected) history.replaceState(null, '', view === 'progress' ? './' : '#' + view);
        window.scrollTo(0, 0);
      },
      async reloadDashboard() {
        if (!this.connected || this.refreshing) return;
        this.refreshing = true;
        try {
          const response = await fetch('./api/dashboard');
          if (!response.ok) throw new Error();
          this.snapshot = await response.json();
          this.loadError = '';
        } catch {
          this.loadError = '无法刷新看板数据，请重新启动看板后刷新。';
        } finally { this.refreshing = false; }
      },
      rate(value) { return value == null ? '—' : (value * 100).toFixed(1) + '%'; },
      openTask(row) {
        if (this.activeTask === 'matches') return this.chooseView('jobs', 'matches');
        return this.showDetail(row, 'records');
      },
      taskHint(row) {
        if (this.activeTask === 'matches') return [row.salary, this.matches[row.match]].filter(Boolean).join(' · ');
        if (this.activeTask === 'followup') return '上次发信 ' + this.pretty(row.sentAt);
        if (this.activeTask === 'interview') return '核对时间 ' + this.pretty(row.stageAt);
        return (row.recruiter || 'HR') + ' 来信 ' + this.pretty(row.lastInboundAt);
      },
      showWork(stage = '', kind = '', platform = '') {
        const flag = Object.hasOwn(flags, stage) ? stage : '';
        if (this.view === 'records' && this.mode === 'records') {
          const field = flag ? 'flag' : 'stage';
          this.filters[field] = this.filters[field] === stage ? '' : stage;
        } else {
          this.filters = { ...filters(), stage: flag ? '' : stage, flag, kind, platform };
          this.moreFilters = false;
        }
        this.mode = 'records';
        this.page = 0;
        this.chooseView('records');
      },
      chooseFlag(flag) {
        this.filters.flag = this.filters.flag === flag ? '' : flag;
        this.page = 0;
      },
      async changeListing(job, action) {
        if (this.saving || !job) return;
        if (action === 'block' && !job.blocked && !window.confirm('屏蔽「' + job.company + '」？以后将跳过这家公司，已保存的进展会保留。')) return;
        const { platform, id, company } = job;
        this.saving = true;
        this.recordNotice = '';
        this.listingNotice = '';
        try {
          const input = action === 'favorite' ? { favorite: !job.favoriteAt } : { blocked: !job.blocked };
          const res = await fetch('./api/listing', { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ platform, id, company, action, ...input }) });
          const snapshot = await res.json();
          if (!res.ok) throw new Error(snapshot.error);
          this.snapshot = snapshot;
          this.listingNotice = action === 'favorite' ? (input.favorite ? '已加入我的收藏。' : '已取消收藏。')
            : (input.blocked ? '已屏蔽，可在「已屏蔽」中取消。' : '已取消屏蔽。');
        } catch (error) { this.listingNotice = error.message || '未能保存，请稍后重试。'; }
        finally { this.saving = false; }
      },
      async changeRecord(changes) {
        const item = this.detailRecord;
        this.saving = true;
        this.listingNotice = '';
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
      contact(row) { return recordActions[actionGroup(row)]; },
      recordFlag(row) {
        if (this.filters.flag && marked(row, this.filters.flag)) return this.filters.flag;
        return ['reply','read','followup','closed','blocked','stopped'].find(flag => marked(row,flag));
      },
      recordFlags(row) { return Object.keys(flags).filter(flag => marked(row, flag)).map(flag => flags[flag]); },
      actionDetails(row) {
        return [row.applied && '正式投递', row.resumeSent && '会话发简历', row.contacted && '主动开聊'].filter(Boolean).join(' / ') || '暂无动作记录';
      },
      dates(row) { return this.mode === 'records' ? [row.lastDay,row.lastAt] : [row.date,row.at]; },
      when(row) { return this.formatDate(...this.dates(row)); },
      togglePlatform(id) { this.filters.platform = this.filters.platform === id ? '' : id; this.page = 0; },
      changePage(amount) { this.page = Math.max(0, Math.min(this.page + amount, this.pages - 1)); },
      chooseMode(mode) {
        if (mode === this.mode) return;
        this.mode = mode;
        this.moreFilters = false;
        Object.assign(this.filters, { kind: '', stage: '', flag: '', result: '', order: 'recent' });
        this.page = 0;
      },
      showPending() { this.chooseView('records'); this.moreFilters = false; this.mode = 'events'; this.filters = { ...filters(), result: 'pending' }; this.page = 0; },
      clearFilters() { this.moreFilters = false; this.filters = filters(); this.page = 0; },
      async showDetail(row, mode = this.mode) {
        this.recordNotice = '';
        this.listingNotice = '';
        this.detailItem = row;
        this.detailMode = mode;
        await this.$nextTick();
        this.$refs.detailDialog.showModal();
      },
    },
  }).component('nearby-panel', window.JobTrailNearby).component('profile-panel', window.JobTrailProfile)
    .component('chat-panel', window.JobTrailChats)
    .component('job-list', window.JobTrailSelection).mount('#app');
})();
