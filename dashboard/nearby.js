(() => {
  'use strict';

  // ZeQi uses AMap's GCJ-02 road tiles. Only these viewport tiles are requested.
  const roadTileUrl = 'https://webrd0{s}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=8&x={x}&y={y}&z={z}';
  const maxZoom = 18;

  // Use classic scripts so the map and the list also work in the file snapshot.
  const scripts = new Map();
  function loadScript(src) {
    if (!scripts.has(src)) scripts.set(src, new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = src;
      script.onload = resolve;
      script.onerror = () => {
        scripts.delete(src);
        script.remove();
        reject(new Error('本地地图组件加载失败'));
      };
      document.head.appendChild(script);
    }));
    return scripts.get(src);
  }

  async function loadLeaflet() {
    await Promise.all([
      window.L || loadScript('./node_modules/leaflet/dist/leaflet.js'),
      window.gcoord || loadScript('./node_modules/gcoord/dist/gcoord.global.prod.js'),
    ]);
    if (!window.L.markerClusterGroup) await loadScript('./node_modules/leaflet.markercluster/dist/leaflet.markercluster.js');
  }

  // Stored points and distances use WGS84. Convert only at the map boundary.
  function pointOnMap({ lat, lng }) {
    const { transform, WGS84, GCJ02 } = window.gcoord;
    const [mapLng, mapLat] = transform([lng, lat], WGS84, GCJ02);
    return [mapLat, mapLng];
  }

  function pointFromMap({ lat, lng }) {
    const { transform, WGS84, GCJ02 } = window.gcoord;
    const [savedLng, savedLat] = transform([lng, lat], GCJ02, WGS84);
    return { lat: savedLat, lng: savedLng };
  }

  // A denied tile can itself be a valid PNG. Only draw successful HTTP responses.
  function streetLayer(onStatus) {
    const tiles = L.gridLayer({
      minZoom: 4, maxZoom, updateWhenIdle: true, updateWhenZooming: false,
      attribution: '底图 &copy; <a href="https://www.amap.com/" target="_blank" rel="noopener noreferrer">高德地图</a>',
    });
    const failed = new Set();
    let blocked = false;
    tiles.createTile = ({ x, y, z }, done) => {
      const tile = document.createElement('canvas');
      tile.width = tile.height = 256;
      const controller = new AbortController();
      tile.cancel = () => controller.abort();
      const url = L.Util.template(roadTileUrl, { s: (Math.abs(x + y) % 4) + 1, x, y, z });
      fetch(url, { credentials: 'omit', signal: controller.signal }).then(async response => {
        if (controller.signal.aborted) return;
        if (!response.ok) {
          if (response.status === 403 || response.status === 429) blocked = true;
          throw new Error('地图请求失败 ' + response.status);
        }
        const bitmap = await createImageBitmap(await response.blob());
        try {
          if (!controller.signal.aborted) tile.getContext('2d').drawImage(bitmap, 0, 0);
        } finally { bitmap.close(); }
      }).then(() => {
        if (!controller.signal.aborted) done(null, tile);
      }, error => {
        if (controller.signal.aborted) return;
        failed.add(tile);
        done(error, tile);
        if (blocked) tiles.remove();
        onStatus(blocked ? 'blocked' : 'network');
      });
      return tile;
    };
    tiles.on('tileunload', ({ tile }) => {
      tile.cancel();
      if (failed.delete(tile) && !failed.size && !blocked) onStatus('');
    });
    return tiles;
  }

  const pointPriority = { manual: 3, platform: 2, amap: 1 };

  function distance(home, place) {
    if (!home || !place) return null;
    const rad = Math.PI / 180;
    const dLat = (place.lat - home.lat) * rad;
    const dLng = (place.lng - home.lng) * rad;
    const a = Math.sin(dLat / 2) ** 2
      + Math.cos(home.lat * rad) * Math.cos(place.lat * rad) * Math.sin(dLng / 2) ** 2;
    return 12_742.0176 * Math.asin(Math.sqrt(Math.min(1, a)));
  }

  async function request(action = '', input) {
    const options = input === undefined ? {} : {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
    };
    if (input===undefined && typeof AbortSignal!=='undefined' && AbortSignal.timeout) options.signal=AbortSignal.timeout(15000);
    const response = await fetch('./api/map' + (action ? '/' + action : ''), options);
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || '本地位置保存失败。');
    return payload;
  }

  window.JobTrailNearby = {
    props: { jobs: { type: Array, required: true }, platforms: { type: Object, required: true }, connected: Boolean,
      busy: Boolean, listingNotice: String },
    emits: ['location-change','change'],
    data() {
      return {
        home: null, points: {}, keyConfigured: false, key: '', settingsOpen: false,
        address: '', addressMatches: [], homeDraft: null, pinDraft: null, pick: null,
        editingHome: false, searching: false, saving: false, error: '', notice: '',
        platform: '', city: '', query: '', limit: 20, selected: null, batch: null, mapKit: null, tileError: '',
        mapIssues: {
          component: '地图组件未加载，请用「打开投递看板」重新启动。仍可查看地点列表和距离。',
          network: '部分底图未能加载。可继续查看地点和距离，可以重试加载。',
          blocked: '高德地图暂时拒绝了底图请求。地点和距离仍可查看。',
        },
        radius: '', scope: 'all',
      };
    },
    computed: {
      cities() {
        return [...new Set(this.jobs.map(job => job.city).filter(Boolean))].sort((a,b) => a.localeCompare(b, 'zh-CN'));
      },
      locations() {
        const groups = new Map();
        const query = this.query.trim().toLocaleLowerCase();
        for (const job of this.jobs) {
          if (this.scope === 'eligible' && (!job.eligible || !job.inScope)) continue;
          if (this.scope === 'favorites' && !job.favoriteAt) continue;
          if (this.scope === 'blocked' && !job.blocked) continue;
          if (this.scope === 'matches' && !job.newMatched) continue;
          if (this.scope === 'active' && job.availability === 'closed') continue;
          if (this.platform && job.platform !== this.platform) continue;
          if (this.city && job.city !== this.city) continue;
          if (query && ![job.company, job.title].join(' ').toLocaleLowerCase().includes(query)) continue;
          for (const place of job.places) {
            const key = JSON.stringify([job.company, place.id]);
            if (!groups.has(key)) {
              groups.set(key, {
                key, company: job.company, place: { ...place, city: job.city }, point: null, jobs: [],
              });
            }
            const group = groups.get(key);
            const cached = this.points[place.id];
            const point = cached?.source === 'manual' ? cached : place.point ?? cached;
            if (point && (pointPriority[point.source] ?? 1) > (pointPriority[group.point?.source] ?? 0)) {
              group.point = point;
              group.place = { ...place, city: job.city };
            }
            group.jobs.push(job);
          }
        }
        return [...groups.values()].map(item => ({ ...item, km: distance(this.home, item.point) }))
          .filter(item => !this.radius || (item.km != null && item.km <= this.radius))
          .sort((a,b) => (a.km ?? Infinity) - (b.km ?? Infinity)
          || Number(!a.point) - Number(!b.point) || a.company.localeCompare(b.company, 'zh-CN'));
      },
      locatedCount() { return this.locations.filter(item => item.point).length; },
      pendingPlaces() {
        return [...new Map(this.locations.filter(item => !item.point && item.place.address)
          .map(item => [item.place.id, item.place])).values()];
      },
    },
    async mounted() {
      try {
        await loadLeaflet();
        if (!this.$refs.mapContainer?.isConnected) return;
        this.createMap();
      } catch {
        this.tileError = 'component';
      }
      if (this.connected) {
        try {
          const data = await request();
          this.home = data.home;
          this.points = data.points;
          this.keyConfigured = data.keyConfigured;
        } catch (error) { this.error = error.message; }
      }
      if (!this.mapKit) return;
      this.drawMarkers();
      this.fitLocations();
      const tiles = streetLayer(status => { this.tileError = status; });
      this.mapKit.tiles = tiles;
      tiles.addTo(this.mapKit.map);
    },
    beforeUnmount() {
      if (this.batch) this.batch.stop = true;
      this.mapKit?.map.remove();
      this.mapKit = null;
    },
    watch: {
      locations() { this.drawMarkers(); },
      platform() { this.limit = 20; this.$nextTick(this.fitLocations); },
      city() { this.limit = 20; this.$nextTick(this.fitLocations); },
      query() { this.limit = 20; },
      radius() { this.limit = 20; this.$nextTick(this.fitLocations); },
      scope() { this.limit = 20; this.$nextTick(this.fitLocations); },
    },
    methods: {
      async syncSaved() {
        if (this.saving || this.batch) return false;
        const previous = this.points;
        const data = await request();
        if (this.saving || this.batch || previous!==this.points) return false;
        this.home=data.home;
        this.points=data.points;
        this.keyConfigured=data.keyConfigured;
      },
      createMap() {
        const region = this.cities.some(city => /东莞|广州|深圳|佛山|惠州/.test(city));
        const map = L.map(this.$refs.mapContainer, { zoomAnimation: false, fadeAnimation: false, minZoom: 4, maxZoom })
          .setView(pointOnMap(region ? { lat: 23.0225, lng: 113.747 } : { lat: 34.3, lng: 106.2 }), region ? 9 : 4);
        const companies = L.markerClusterGroup({
          animate: false, maxClusterRadius: 42, showCoverageOnHover: false, spiderfyDistanceMultiplier: 1.3,
          iconCreateFunction(cluster) {
            const count = cluster.getChildCount();
            return L.divIcon({
              className: 'place-cluster', iconSize: [38, 38],
              html: '<span aria-label="展开附近 ' + count + ' 处工作地点">' + count + '</span>',
            });
          },
        }).addTo(map);
        this.mapKit = Vue.markRaw({
          map, companies, homeLayer: L.layerGroup().addTo(map), preview: L.layerGroup().addTo(map), markers: new Map(),
        });
        map.on('click', event => this.handleMapClick(event.latlng));
      },
      kilometers(km) { return km < 0.1 ? km.toFixed(2) : km.toFixed(1); },
      editHome() {
        this.resetStatus();
        this.clearPick();
        this.editingHome = true;
        this.address = this.home?.address === '家' ? '' : this.home?.address ?? '';
        this.homeDraft = this.home;
      },
      resetAddressMatch() {
        this.addressMatches = [];
        this.homeDraft = null;
        this.pinDraft = null;
        this.drawPreview();
      },
      resetStatus() { this.error = ''; this.notice = ''; },
      async saveServiceKey() {
        this.resetStatus();
        this.saving = true;
        try {
          await request('key', { key: this.key });
          this.keyConfigured = true;
          this.key = '';
          this.settingsOpen = false;
          this.notice = '已保存地址定位设置。';
        } catch (error) { this.error = error.message; }
        finally { this.saving = false; }
      },
      async searchHome() {
        this.resetStatus();
        this.clearPick();
        this.resetAddressMatch();
        this.searching = true;
        try {
          const searched = this.address;
          const { matches } = await request('search', { address: searched });
          if (this.address !== searched || !this.editingHome) return;
          this.addressMatches = matches;
          if (matches.length === 1) this.selectHomeMatch(matches[0]);
          if (!matches.length) this.notice = '未找到精确位置。可以补充门牌，或在地图上选点。';
        } catch (error) { this.error = error.message; }
        finally { this.searching = false; }
      },
      selectHomeMatch(match) {
        this.homeDraft = match;
        this.pinDraft = match;
        this.drawPreview();
        this.mapKit?.map.setView(pointOnMap(match), 16);
      },
      pickHome() {
        this.resetStatus();
        this.pick = { type: 'home' };
        this.pinDraft = this.homeDraft;
        this.drawPreview();
        this.mapKit?.map.getContainer().focus();
      },
      pickWorkplace(item) {
        this.resetStatus();
        this.editingHome = false;
        this.pick = { type: 'workplace', id: item.place.id };
        this.pinDraft = null;
        this.drawPreview();
        this.mapKit?.map.getContainer().focus();
      },
      handleMapClick(coords) {
        if (!this.pick) return;
        this.pinDraft = pointFromMap(coords);
        if (this.pick.type === 'home') this.homeDraft = this.pinDraft;
        this.drawPreview();
      },
      markMapCenter() {
        if (this.mapKit) this.handleMapClick(this.mapKit.map.getCenter());
      },
      clearPick() {
        this.pick = null;
        this.pinDraft = null;
        this.drawPreview();
      },
      cancelPick() {
        this.clearPick();
        this.editingHome = false;
        this.homeDraft = null;
        this.addressMatches = [];
      },
      async saveHome() {
        if (!this.homeDraft) return;
        this.resetStatus();
        this.saving = true;
        try {
          this.home = await request('home', { ...this.homeDraft, address: this.address || this.homeDraft.label });
          this.$emit('location-change');
          this.cancelPick();
          this.notice = '住址已保存，已定位的工作地点已按距离排序。';
          this.drawMarkers();
          this.fitLocations();
        } catch (error) { this.error = error.message; }
        finally { this.saving = false; }
      },
      async saveWorkplace() {
        if (!this.pinDraft || this.pick?.type !== 'workplace') return;
        this.resetStatus();
        this.saving = true;
        try {
          const id = this.pick.id;
          const { point } = await request('pin', { ...this.pinDraft, id });
          this.points[id] = point;
          this.$emit('location-change');
          this.clearPick();
          this.notice = '工作地点已保存。';
        } catch (error) { this.error = error.message; }
        finally { this.saving = false; }
      },
      async locateCompanies() {
        this.resetStatus();
        const inputs = this.pendingPlaces;
        this.batch = { total: inputs.length, done: 0, found: 0, stop: false };
        try {
          for (const place of inputs) {
            if (this.batch.stop) break;
            const { point } = await request('locate', { id: place.id });
            this.batch.done += 1;
            if (!point) continue;
            this.points[place.id] = point;
            this.batch.found += 1;
          }
          const waited = this.batch.done - this.batch.found;
          if (this.batch.found) this.$emit('location-change');
          this.notice = '已定位 ' + this.batch.found + ' 处工作地点' + (waited ? '，另有 ' + waited + ' 处可手动标记。' : '。');
        } catch (error) {
          this.error = error.message + (this.batch.found ? ' 已定位的地点已保存。' : '');
        } finally {
          this.batch = null;
          this.fitLocations();
        }
      },
      drawPreview() {
        if (!this.mapKit) return;
        this.mapKit.preview.clearLayers();
        if (!this.pinDraft) return;
        L.circleMarker(pointOnMap(this.pinDraft), {
          color: '#173747', fillColor: '#ffc46b', fillOpacity: 1, radius: 11, weight: 3, interactive: false,
        }).addTo(this.mapKit.preview);
      },
      drawMarkers() {
        const kit = this.mapKit;
        if (!kit) return;
        kit.companies.clearLayers();
        kit.homeLayer.clearLayers();
        kit.markers.clear();
        if (this.home) {
          const icon = L.divIcon({ className: 'home-icon', html: '<span>家</span>', iconSize: [32,32], iconAnchor: [16,16] });
          L.marker(pointOnMap(this.home), { icon, title: '家', alt: '家', zIndexOffset: 1000 }).addTo(kit.homeLayer);
        }
        const located = this.locations.filter(item => item.point);
        for (const item of located) {
          const icon = L.divIcon({ className: 'company-icon', html: '<span></span>', iconSize: [24,24] });
          const marker = L.marker(pointOnMap(item.point), { icon, title: item.company, alt: item.company })
            .bindTooltip(() => {
              const name = document.createElement('span');
              name.textContent = item.company + (item.km === null ? '' : ' · ' + this.kilometers(item.km) + ' 公里');
              return name;
            }).on('click', () => {
              this.selected = item.key;
              const index = this.locations.findIndex(place => place.key === item.key);
              this.limit = Math.max(this.limit, index + 1);
              this.$nextTick(() => {
                const list = this.$refs.distanceList;
                const row = list?.children[index];
                if (row && list.scrollHeight > list.clientHeight) list.scrollTop += row.getBoundingClientRect().top - list.getBoundingClientRect().top;
              });
            });
          kit.markers.set(item.key, marker);
        }
        kit.companies.addLayers([...kit.markers.values()]);
      },
      fitLocations() {
        if (!this.mapKit || this.pick) return;
        const map = this.mapKit.map;
        const points = this.locations.filter(item => item.point).map(item => pointOnMap(item.point));
        if (this.home) points.push(pointOnMap(this.home));
        if (points.length === 1) map.setView(points[0], 14);
        else if (points.length) map.fitBounds(points, { padding: [36,36], maxZoom: 15 });
        map.invalidateSize({ pan: false });
      },
      focusLocation(item) {
        if (!this.mapKit || !item.point) return;
        this.selected = item.key;
        const kit = this.mapKit;
        const marker = kit.markers.get(item.key);
        if (!marker) return;
        kit.map.setView(pointOnMap(item.point), Math.max(14, kit.map.getZoom()), { animate: false });
        kit.companies.zoomToShowLayer(marker, () => {
          if (this.mapKit === kit && this.selected === item.key) marker.openTooltip();
        });
      },
    },
    template: `
      <section class="nearby-panel">
        <div class="page-heading">
          <div><h2>离家最近</h2><p>从住址到实际工作地点的直线距离</p></div>
          <button v-if="connected" type="button" class="button" @click="settingsOpen = !settingsOpen">地址定位设置</button>
        </div>

        <p v-if="!connected" class="status-line">双击项目里的「打开投递看板」启动本地服务，即可保存住址和工作地点。</p>
        <div v-if="settingsOpen && connected" class="panel location-settings">
          <div><h2>高德地址定位</h2><p class="muted">输入 Web 服务 Key 后，可按地址定位。点击查找或批量定位时会向高德发送相应的地址。</p></div>
          <label>Web 服务 Key<input v-model.trim="key" type="password" autocomplete="off" placeholder="在高德开放平台申请"></label>
          <button type="button" class="button primary" :disabled="!key || saving" @click="saveServiceKey">保存 Key</button>
          <a href="https://lbs.amap.com/api/webservice/summary/" target="_blank" rel="noopener noreferrer">申请说明</a>
        </div>

        <div class="home-band">
          <div><span class="location-tag">家</span><strong>{{ home?.address || '尚未设置家的位置' }}</strong></div>
          <button v-if="connected && !editingHome" type="button" class="button primary" @click="editHome">{{ home ? '修改住址' : '添加住址' }}</button>
        </div>
        <div v-if="editingHome" class="panel home-editor">
          <label>住址<input v-model.trim="address" autocomplete="off" placeholder="例如：东莞市南城街道某小区" @input="resetAddressMatch"></label>
          <button type="button" class="button" :disabled="searching || !address || !keyConfigured" @click="searchHome">{{ searching ? '查找中' : '查找地址' }}</button>
          <button type="button" class="button" :disabled="!mapKit" @click="pickHome">地图选点</button>
          <button type="button" class="button primary" :disabled="!homeDraft || saving" @click="saveHome">保存住址</button>
          <button type="button" class="button" @click="cancelPick">取消</button>
          <p v-if="!keyConfigured" class="muted editor-note">可以直接在地图上标记住址。文字查找需要高德 Web 服务 Key。</p>
          <div class="address-results" v-if="addressMatches.length">
            <button type="button" class="button" v-for="match in addressMatches" :key="match.lat + ',' + match.lng" @click="selectHomeMatch(match)">{{ match.label }}</button>
          </div>
        </div>

        <p v-if="error || notice" class="status-line" :class="{ error }" role="status">{{ error || notice }}</p>
        <div class="nearby-layout">
          <section class="panel map-panel" aria-label="工作地点地图">
            <div class="map-header"><h2>工作地点</h2><button type="button" class="button" :disabled="!mapKit" @click="fitLocations">查看全部地点</button></div>
            <div v-if="pick" class="pin-banner">
              <span>{{ pick.type === 'home' ? '点击地图设置家的位置' : '点击地图标记这处工作地点' }}</span>
              <button v-if="pick.type === 'workplace'" type="button" class="button primary" :disabled="!pinDraft || saving" @click="saveWorkplace">保存标记</button>
              <button type="button" class="button" @click="cancelPick">取消选点</button>
            </div>
            <div ref="mapContainer" class="map" aria-label="住址与公司位置" @keydown.enter.self.prevent="markMapCenter"></div>
            <p v-if="tileError" class="map-note issue" role="status">
              {{ mapIssues[tileError] }}
              <button v-if="tileError === 'network'" type="button" class="profile-link" @click="mapKit.tiles.redraw()">重新加载底图</button>
            </p>
            <p v-else-if="locatedCount > 1" class="map-note">数字表示附近的工作地点数。点击数字展开，点击蓝点查看公司。</p>
          </section>

          <section class="panel distance-panel" aria-labelledby="nearby-heading">
            <div class="distance-title"><h2 id="nearby-heading">按离家距离</h2><span>{{ locatedCount }} / {{ locations.length }} 处已定位</span></div>
            <div class="near-filters">
              <label class="search-field">搜索<input v-model="query" type="search" placeholder="公司或岗位"></label>
              <label>平台<select v-model="platform"><option value="">全部平台</option><option v-for="(label, id) in platforms" :key="id" :value="id">{{ label }}</option></select></label>
              <label>城市<select v-model="city"><option value="">全部城市</option><option v-for="name in cities" :key="name">{{ name }}</option></select></label>
              <label>离家距离<select v-model="radius" :disabled="!home"><option value="">不限</option><option v-for="n in [5,10,15,20,30,50]" :key="n" :value="n">{{ n }} 公里内</option></select></label>
              <label>岗位范围<select v-model="scope"><option value="all">全部岗位</option><option value="active">隐藏已下架</option><option value="eligible">通过初筛</option><option value="favorites">我的收藏</option><option value="blocked">已跳过</option><option value="matches">今日新匹配</option></select></label>
            </div>
            <p class="result-count" v-if="listingNotice" role="status">{{ listingNotice }}</p>
            <div v-if="connected && pendingPlaces.length" class="locate-actions">
              <button v-if="batch" type="button" class="button" @click="batch.stop = true">停止定位</button>
              <button v-else type="button" class="button" :disabled="!keyConfigured" @click="locateCompanies">定位公司地址</button>
              <small v-if="batch">{{ batch.done }} / {{ batch.total }}</small>
              <small v-else-if="!keyConfigured">有平台坐标的岗位可直接排序。其余地点可在地图标记。</small>
            </div>
            <p class="empty" v-if="!locations.length">当前筛选没有工作地点。</p>
            <ol v-else class="distance-list" ref="distanceList">
              <li v-for="item in locations.slice(0, limit)" :key="item.key" :class="{ selected: selected === item.key }">
                <div class="distance-row">
                  <button type="button" class="job-link" :disabled="!item.point || !mapKit" @click="focusLocation(item)">{{ item.company }}</button>
                  <b v-if="item.km !== null" class="num">{{ kilometers(item.km) }} <small>公里</small></b>
                  <small v-else>{{ item.point ? '待设住址' : '待定位' }}</small>
                </div>
                <p>{{ item.place.address || item.place.city || '地址未收录' }}<span v-if="item.place.kind === 'office'" class="muted"> · 公司办公地址</span><span v-if="item.point?.source === 'platform'" class="muted"> · 平台坐标</span></p>
                <ul class="roles">
                  <li v-for="job in item.jobs" :key="job.platform + job.id">
                    <a v-if="job.url" :href="job.url" target="_blank" rel="noopener noreferrer">{{ job.title }}</a><span v-else>{{ job.title }}</span>
                    <button type="button" v-if="connected" class="profile-link map-star" :aria-pressed="!!job.favoriteAt" :disabled="busy"
                      @click="$emit('change',job,'favorite')">{{ job.favoriteAt ? '★ 已收藏' : '☆ 收藏' }}</button>
                    <small>{{ platforms[job.platform] || job.platform }}<template v-if="job.salary"> · {{ job.salary }}</template><template v-if="job.availability === 'closed'"> · 已下架</template></small>
                  </li>
                </ul>
                <button v-if="connected && mapKit && !item.point" class="text-button" type="button" @click="pickWorkplace(item)">在地图标记</button>
              </li>
            </ol>
            <button v-if="locations.length > limit" type="button" class="button more" @click="limit += 20">查看更多</button>
          </section>
        </div>
      </section>
    `,
  };
})();
