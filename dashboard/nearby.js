(() => {
  'use strict';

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
    const response = await fetch('./api/map' + (action ? '/' + action : ''), options);
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || '本地位置保存失败。');
    return payload;
  }

  window.JobTrailNearby = {
    template: '#nearby-panel',
    props: { jobs: { type: Array, required: true }, platforms: { type: Object, required: true }, connected: Boolean,
      busy: Boolean, listingNotice: String },
    emits: ['location-change','change'],
    data() {
      return {
        home: null, points: {}, keyConfigured: false, key: '', settingsOpen: false,
        address: '', addressMatches: [], homeDraft: null, pinDraft: null, pick: null,
        editingHome: false, searching: false, saving: false, error: '', notice: '',
        platform: '', city: '', query: '', limit: 20, selected: null, batch: null, mapKit: null, tileError: false,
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
      const region = this.cities.some(city => /东莞|广州|深圳|佛山|惠州/.test(city));
      const map = L.map(this.$refs.mapContainer, { zoomAnimation: false, fadeAnimation: false })
        .setView(region ? [23.0225, 113.747] : [34.3, 106.2], region ? 9 : 4);
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      }).on('tileerror', () => { this.tileError = true; }).on('tileload', () => { this.tileError = false; }).addTo(map);
      this.mapKit = Vue.markRaw({ map, layers: L.layerGroup().addTo(map), preview: L.layerGroup().addTo(map), markers: new Map() });
      map.on('click', event => this.handleMapClick(event.latlng));
      if (this.connected) {
        try {
          const data = await request();
          this.home = data.home;
          this.points = data.points;
          this.keyConfigured = data.keyConfigured;
        } catch (error) { this.error = error.message; }
      }
      this.drawMarkers();
      this.fitLocations();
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
        this.mapKit?.map.setView([match.lat, match.lng], 16);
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
        this.pinDraft = { lat: coords.lat, lng: coords.lng };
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
        L.circleMarker([this.pinDraft.lat, this.pinDraft.lng], {
          color: '#173747', fillColor: '#ffc46b', fillOpacity: 1, radius: 11, weight: 3, interactive: false,
        }).addTo(this.mapKit.preview);
      },
      drawMarkers() {
        const kit = this.mapKit;
        if (!kit) return;
        kit.layers.clearLayers();
        kit.markers.clear();
        if (this.home) {
          const icon = L.divIcon({ className: 'home-icon', html: '<span>家</span>', iconSize: [32,32], iconAnchor: [16,16] });
          L.marker([this.home.lat, this.home.lng], { icon, title: '家', alt: '家', zIndexOffset: 700 }).addTo(kit.layers);
        }
        const located = this.locations.filter(item => item.point);
        located.forEach((item, index) => {
          const rank = this.home ? String(index + 1) : '•';
          const icon = L.divIcon({ className: 'company-icon', html: '<span>' + rank + '</span>', iconSize: [26,26], iconAnchor: [13,13] });
          const marker = L.marker([item.point.lat, item.point.lng], { icon, title: item.company, alt: item.company })
            .bindTooltip(() => {
              const name = document.createElement('span');
              name.textContent = item.company + (item.km === null ? '' : ' · ' + this.kilometers(item.km) + ' 公里');
              return name;
            }).on('click', () => { this.selected = item.key; })
            .addTo(kit.layers);
          kit.markers.set(item.key, marker);
        });
      },
      fitLocations() {
        if (!this.mapKit || this.pick) return;
        const map = this.mapKit.map;
        const points = this.locations.filter(item => item.point).map(item => [item.point.lat, item.point.lng]);
        if (this.home) points.push([this.home.lat, this.home.lng]);
        if (points.length === 1) map.setView(points[0], 14);
        else if (points.length) map.fitBounds(points, { padding: [36,36], maxZoom: 15 });
        map.invalidateSize({ pan: false });
      },
      focusLocation(item) {
        if (!this.mapKit || !item.point) return;
        this.selected = item.key;
        this.mapKit.map.setView([item.point.lat, item.point.lng], Math.max(14, this.mapKit.map.getZoom()));
        this.mapKit.markers.get(item.key)?.openTooltip();
      },
    },
  };
})();
