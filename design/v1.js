(() => {
  'use strict';
  const pages={today:'今天',jobs:'找岗位',apply:'投递与沟通',interviews:'面试',review:'复盘'};
  const headings={today:'今天',jobs:'找岗位',apply:'投递与沟通',interviews:'面试安排',review:'求职复盘'};
  const interview={upcoming:'待面试',waiting:'等结果',offer:'Offer',done:'已结束'};
  const applied={reply:'待我回复',sent:'等 HR 回复',follow:'可跟进',archive:'已归档'};
  const platforms=['BOSS直聘','前程无忧','猎聘','智联招聘'];
  const colors=Object.fromEntries(platforms.map((p,i)=>[p,['#12a99c','#ee8031','#e35334','#336be9'][i]]));
  const modeIcon={'方式待确认':'clock','视频面试':'video','现场面试':'pin','电话面试':'phone'};
  const cities=['东莞','广州','深圳','佛山'];
  const outcomes=['面试未通过','我已拒绝','已入职'];
  const mapping=[
    ['简历与偏好','右上角设置','简历版本、条件、住址、招呼及跟进规则放在一起。日常无需重复填写。'],
    ['总览的待办','今天','只展示要处理的约面、来信、跟进和 Offer。点一下回到对应机会。'],
    ['选岗位、离家最近','找岗位','用同一份列表筛选、收藏、按距离排序或切换地图。确认投递后转入沟通。'],
    ['投递明细、聊天记录','投递与沟通','把聊天放回对应岗位。未关联会话可在这里补关联。长期未回只归档该岗位，有回复再恢复。'],
    ['面试进展、投递里的面试更新','面试','只在这里维护轮次、安排和结果。面试后停止常规跟进，跨平台保留来源。'],
    ['总览图表、效果分析','复盘','集中看趋势、平台和各阶段转化。根据结果回到偏好调整方向。'],
  ];
  const glyphs={
    user:'M15.7 7.3a3.7 3.7 0 1 1-7.4 0 3.7 3.7 0 0 1 7.4 0ZM4.5 20v-1.5c0-3 3-5 7.5-5s7.5 2 7.5 5V20',
    route:'M9 6a2.7 2.7 0 1 1-5.4 0A2.7 2.7 0 0 1 9 6ZM20.5 18a2.7 2.7 0 1 1-5.4 0 2.7 2.7 0 0 1 5.4 0ZM9 6h8a3 3 0 0 1 0 6H7a3 3 0 0 0 0 6h8',
    search:'M18 10.8a7.2 7.2 0 1 1-14.4 0 7.2 7.2 0 0 1 14.4 0ZM16 16l5 5',
    plus:'M5 12h14M12 5v14',left:'M15 5l-7 7 7 7',right:'M9 5l7 7-7 7',x:'M6 6l12 12M6 18L18 6',check:'M4 12l5 5L20 6',
    chat:'M6 4h12a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3h-8l-6 3v-4a3 3 0 0 1-1-2V7a3 3 0 0 1 3-3ZM8 9h8M8 13h5',
    edit:'M16 4l4 4M4 20l1-4L17 4a2.8 2.8 0 0 1 4 4L9 20l-5 1ZM14 20h7',video:'M5 6h9a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2ZM16 10l5-3v10l-5-3',
    pin:'M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 0 1 16 0ZM15 10a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
    phone:'M7 3H4q-1 0-1 2c1 9 7 15 16 16q2 0 2-2v-3l-5-2-2 2-6-6 2-2-2-5Z',
    clock:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 7v5l3 2',gift:'M3 9h18v4H3ZM5 13v8h14v-8M12 9v12M12 9C4 9 3 3 8 3q3 0 4 6 1-6 4-6c5 0 4 6-4 6Z',
    note:'M5 3h14a1 1 0 0 1 1 1v11l-6 6H5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1ZM14 21v-6h6M8 8h8M8 12h4',
    calendar:'M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM3 10h18M8 3v4M16 3v4M8 15h3',
    link:'M14 10a4 4 0 0 0-6 0l-4 4a4 4 0 0 0 6 6l3-3M10 14a4 4 0 0 0 6 0l4-4a4 4 0 1 0-6-6l-3 3',
    map:'M3 5l6-2 6 3 6-2v15l-6 2-6-3-6 2ZM9 3v15M15 6v15',
    list:'M8 6h13M8 12h13M8 18h13M3 6h1M3 12h1M3 18h1',
    star:'M12 3l3 6 6.5 1-4.7 4.6 1.1 6.5-5.9-3-5.9 3 1.1-6.5L2.5 10 9 9Z',
  };
  const logos=[
    ['#e8efff','#2d5fe7','M3 19 21 4l-6 16-4-5 6-7-8 6-1 4Z'],
    ['#daf4ed','#078776','M6 18a6 6 0 1 1 0-12h12a6 6 0 0 1 0 12h-3v-4h3a2 2 0 0 0 0-4H6a2 2 0 1 0 0 4h3v4ZM10 12h4v9h-4Z'],
    ['#f0ebff','#8053c7','M3 8 12 3l9 5-9 5ZM3 11l9 5 9-5v5l-9 5-9-5Z'],
    ['#fff0e3','#d87425','M12 2l3 7 7 3-7 3-3 7-3-7-7-3 7-3Z'],
    ['#e2f6fa','#1885ad','M2 13 10 4l3 4-7 9ZM9 17l7-9 6 9h-5l-1-2-2 2Z'],
    ['#fce7ec','#cf4767','M12 21Q-3 11 4 5q4-3 8 1 4-4 8-1 7 6-8 16Z'],
  ];
  const dateAt=delta=>{
    const d=new Date(Date.now()+delta*86400000);
    return new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai'}).format(d);
  };
  const today=dateAt(0);
  const dayText=d=>d?(+d.slice(5,7))+'月'+(+d.slice(8))+'日':'日期待定';
  const weekday=d=>d?'周'+'日一二三四五六'[new Date(d+'T12:00:00+08:00').getUTCDay()]:'';
  const relative=d=>!d?'时间待定':d===today?'今天':d===dateAt(1)?'明天':dayText(d);
  const roundName=n=>['','一面','二面','三面','四面','五面'][n] || '第 '+n+' 轮';
  const norm=s=>(s||'').normalize('NFKC').replace(/\s/g,'').toLowerCase();
  const key=r=>norm(r.company)+'|'+norm(r.role)+'|'+norm(r.city);
  const same=(a,b)=>norm(a.company)===norm(b.company)&&(!a.role||!b.role||norm(a.role)===norm(b.role))&&(!a.city||!b.city||a.city===b.city);
  const matches=(r,q)=>norm([r.company,r.role,r.hr].join(' ')).includes(norm(q));
  const skip=r=>r.phase==='done'&&['面试未通过','我已拒绝'].includes(r.result);
  const isInterview=r=>Object.hasOwn(interview,r.phase);
  const last=r=>r.rounds.at(-1);
  const event=(label,offset=0,note='')=>({date:dayText(dateAt(offset)),stamp:dateAt(offset),label,note});
  const blank=()=>({date:'',time:'',mode:'方式待确认',place:'',note:'',result:'',phase:'upcoming',accepted:false,company:'',role:'',round:1});
  const round=d=>({date:d.date,time:d.time,mode:d.mode,place:d.place,note:d.note});
  let sequence=0;
  function make(company,role,city,source,phase,logo,hr='',msg=''){
    const p=platforms[source];
    const r={id:++sequence,company,role,city,phase,logo,hr,sources:p?[p]:[],messages:[],events:[],rounds:[],result:'',accepted:false,offerEver:false};
    if(phase!=='jobs'&&p){
      r.events.push(event(p+' 投递简历',-9));
      if(msg){
        r.messages.push({who:'我',p,text:'您好，我有企业知识库和智能体应用的项目经验，想进一步了解这个岗位。'},{who:hr,p,text:msg});
        r.events.unshift(event(hr+' 回复了消息',-7));
      }
    }
    return r;
  }
  function sample(){
    const data=[];
    function schedule(company,role,city,p,stage,n,hr,delta,time,mode,place,note,result=''){
      const r=make(company,role,city,p,stage,n,hr,'您好，简历已收到。方便约个时间聊聊项目吗？');
      if(company==='云帆智能'){
        r.rounds.push({date:dateAt(-3),time:'10:00',mode:'视频面试',place:'腾讯会议',note:'聊了知识库召回率和上线后的效果评估。'});
        r.events.unshift(event('一面通过',-2,r.rounds[0].note));
      }
      r.rounds.push({date:delta===null?'':dateAt(delta),time,mode,place,note});
      r.result=result;
      r.offerEver=stage==='offer'||result==='已入职';
      if(stage==='waiting') r.events.unshift(event('一面结束，等待反馈',delta));
      if(stage==='offer') r.events.unshift(event('收到 Offer',-1));
      if(stage==='done') r.events.unshift(event(result,-1));
      if(stage==='upcoming') r.messages.push({who:hr,p:platforms[p],text:time?'已约好'+dayText(last(r).date)+' '+time+'，到时见。':'具体时间稍后确认。'});
      data.push(r);
    }
    schedule('云帆智能','AI 应用开发工程师','东莞 · 松山湖',0,'upcoming',0,'林女士',0,'16:00','视频面试','腾讯会议','准备知识库项目演示，重点讲检索优化。');
    schedule('青禾科技','大模型应用工程师','广州 · 天河',1,'upcoming',1,'陈先生',1,'10:30','现场面试','天河软件园','带一份纸质简历。');
    schedule('叠境数字','智能体开发工程师','深圳 · 南山',2,'upcoming',2,'李女士',1,'15:00','视频面试','飞书会议','');
    schedule('星桥软件','AI 全栈工程师','东莞 · 南城',3,'upcoming',3,'黄先生',null,'','电话面试','','HR 在协调面试官时间。');
    schedule('蓝屿互联','知识库应用开发','深圳',3,'waiting',4,'张女士',-1,'14:00','视频面试','飞书会议','约定本周内反馈。');
    schedule('映川数据','AI 解决方案开发','广州',0,'waiting',5,'王女士',-2,'11:00','现场面试','琶洲','');
    schedule('栖木云','智能应用开发工程师','东莞',2,'offer',1,'周先生',-4,'15:00','视频面试','','月薪 18K，双休。周五前答复。');
    schedule('望岳网络','AI 应用工程师','广州',0,'done',2,'吴女士',-5,'11:00','现场面试','','技术方向不匹配。','面试未通过');
    schedule('智研科技','Agent 开发工程师','佛山',1,'done',3,'孙先生',-6,'09:30','电话面试','','通勤时间较长。','我已拒绝');
    data.push(
      make('海图科技','AI 应用开发工程师','东莞',0,'reply',4,'李女士','明天下午可以视频面试吗？'),
      make('海图科技','AI 应用开发工程师','东莞',1,'sent',4,'张先生','已收到，技术面试会由李女士联系您。'),
      make('回声智能','大模型应用工程师','广州',2,'reply',2,'胡先生','可以发一份你做过的智能体项目介绍吗？'),
      make('松果信息','RAG 应用开发','东莞',3,'follow',1,'许女士'),
      make('维度引擎','AI 全栈工程师','深圳',1,'sent',5,'梁女士'),
      make('点墨软件','企业智能体开发','佛山',3,'archive',3,'马先生'),
    );
    for(const item of [
      ['星序科技','AI 应用开发工程师','东莞',0,0,6.4,'15–22K'],
      ['鲸舟智能','企业智能体开发','广州',1,4,63,'16–25K'],
      ['竹间云创','大模型应用工程师','深圳',2,1,47,'18–26K'],
      ['数棱科技','AI 全栈工程师','东莞',3,2,4.8,'14–20K'],
      ['光合软件','知识库应用开发','佛山',0,3,86,'13–19K'],
      ['望岳网络','智能应用开发','广州',3,2,72,'14–19K'],
    ]){
      const [c,r,city,p,n,km,salary]=item;
      data.push({...make(c,r,city,p,'jobs',n),km,salary,star:n===1});
    }
    return data;
  }
  function totals(items){
    const groups=new Map();
    for(const r of items){
      const k=key(r);
      if(!groups.has(k)) groups.set(k,[]);
      groups.get(k).push(r);
    }
    const grouped=[...groups.values()];
    const count=fn=>grouped.filter(set=>set.some(fn)).length;
    return {已投递:grouped.length,有回复:count(r=>r.messages.some(m=>m.who!=='我')||isInterview(r)),进入面试:count(isInterview),拿到Offer:count(r=>r.offerEver),已入职:count(r=>r.result==='已入职')};
  }
  let timer;
  const app=Vue.createApp({
    data(){
      return {
        pages,headings,interview,platforms,colors,modeIcon,cities,outcomes,mapping,dayText,weekday,today,relative,roundName,skip,isInterview,last,
        rows:sample(),page:'interviews',bucket:'upcoming',drill:false,selected:null,query:'',platform:'',
        panel:'',notice:'',error:'',undoState:null,draft:blank(),fixed:false,manual:false,extras:false,from:'',lookup:'',picks:[],target:null,
        prefs:{resume:'AI 应用开发 · 项目版',field:'AI 应用开发',city:'',days:3,max:2,greeting:'您好，我有企业知识库和智能体应用的开发经验，希望了解这个岗位。'},prefsDraft:{},
        scope:'待选择',city:'',sort:'最新发布',mapMode:false,mapPick:null,
      };
    },
    computed:{
      categories(){return this.page==='interviews'?interview:applied;},
      applicable(){return this.rows.filter(r=>Object.hasOwn(this.categories,r.phase));},
      availablePlatforms(){return platforms.filter(p=>this.applicable.some(r=>r.sources.includes(p))).concat(this.applicable.some(r=>!r.sources.length)?['手动添加']:[]);},
      matching(){return this.applicable.filter(r=>matches(r,this.query)&&(!this.platform||r.sources.includes(this.platform)||(!r.sources.length&&this.platform==='手动添加')));},
      list(){
        const sortKey=r=>(last(r).date||'9999')+(last(r).time||'99:99');
        const items=this.matching.filter(r=>r.phase===this.bucket);
        return this.bucket==='upcoming'?items.sort((a,b)=>sortKey(a).localeCompare(sortKey(b))):items;
      },
      current(){return this.list.find(r=>r.id===this.selected)||this.list[0];},
      choices(){
        return this.rows.filter(r=>Object.hasOwn(applied,r.phase)&&(!this.from||r.sources.includes(this.from))&&matches(r,this.lookup)
          &&(this.panel!=='link'||same(r,this.target)));
      },
      selectedRows(){return this.picks.map(id=>this.rows.find(r=>r.id===id)).filter(Boolean);},
      otherSources(){return this.rows.filter(r=>r!==this.target&&Object.hasOwn(applied,r.phase)&&same(this.target,r));},
      possible(){return this.draft.company?this.rows.filter(r=>r.phase!=='jobs'&&norm(r.company).includes(norm(this.draft.company))).slice(0,5):[];},
      modalName(){
        return ({add:'添加面试',link:'关联已有投递',edit:this.draft.phase==='done'?'登记面试结果':'更新面试',next:'安排'+roundName((this.target?.rounds.length||0)+1),chat:(this.current?.company||'')+'的聊天记录',profile:'简历与偏好',guide:'每个页面做什么',result:'这轮面试怎么样？'})[this.panel];
      },
      tasks(){
        const items=[];
        for(const r of this.rows){
          const push=(type,todo,action,order)=>items.push({...r,type,todo,action,order});
          if(r.phase==='upcoming'&&last(r).date===today) push('今天的面试',last(r).time+'　'+roundName(r.rounds.length)+'　'+last(r).mode,'看安排',0);
          else if(r.phase==='reply') push('HR 来信',r.messages.at(-1)?.text||'查看最新回复','查看沟通',1);
          else if(r.phase==='upcoming'&&(!last(r).date||last(r).date<today)) push('待确认',last(r).date?'面试时间已过，补记反馈':'面试时间还没定','更新安排',2);
          else if(r.phase==='follow') push('可跟进','已到跟进时间','查看沟通',3);
          else if(r.phase==='offer'&&!r.accepted) push('待决定',last(r).note||'已收到 Offer','查看 Offer',4);
          else if(r.phase==='done'&&!r.result) push('待补录','请确认面试结果','补录结果',5);
        }
        return items.sort((a,b)=>a.order-b.order);
      },
      opportunities(){
        const items=this.rows.filter(r=>r.phase==='jobs'&&matches(r,this.query)&&(!this.city||this.city===r.city)
          &&(this.scope==='已跳过'?this.excludedBy(r):!this.excludedBy(r)&&(this.scope!=='已收藏'||r.star)));
        return this.sort==='离家最近'?items.sort((a,b)=>a.km-b.km):items;
      },
      applications(){return this.rows.filter(r=>r.phase!=='jobs'&&r.sources.length);},
      funnel(){return totals(this.applications);},
    },
    watch:{
      query(){this.selectMatches();},
      platform(){this.selectMatches();},
    },
    mounted(){
      this.route();
      window.addEventListener('hashchange',()=>this.route());
    },
    methods:{
      reset(){location.reload();},
      route(){
        const choice=location.hash.slice(1);
        this.jump(Object.hasOwn(pages,choice)?choice:'interviews');
        if(choice==='guide') this.open('guide');
        if(choice==='add') this.add();
      },
      jump(page){
        if(this.$refs.modal.open) this.close();
        this.page=page;this.selected=null;this.query='';this.platform='';this.drill=false;
        if(['interviews','apply'].includes(page))this.bucket=Object.keys(this.categories).find(k=>this.rows.some(r=>r.phase===k))||Object.keys(this.categories)[0];
        if(page==='jobs'){this.city=this.prefs.city;this.scope='待选择';this.mapMode=false;this.mapPick=null;}
        if(location.hash!=='#'+page) history.replaceState(null,'','#'+page);
        window.scrollTo(0,0);
      },
      selectMatches(){
        if((this.query||this.platform)&&!this.list.length&&this.matching.length)
          this.bucket=Object.keys(this.categories).find(k=>this.matching.some(r=>r.phase===k));
      },
      changeBucket(k){this.bucket=k;this.selected=null;this.drill=false;},
      pick(r){
        this.selected=r.id;this.drill=true;
        if(window.matchMedia('(max-width:760px)').matches)window.scrollTo(0,0);
        this.$nextTick(()=>{const q=document.querySelector('.queue');if(q) {
          const active=q.querySelector('[aria-pressed=true]');
          if(active&&(active.getBoundingClientRect().bottom>q.getBoundingClientRect().bottom||active.getBoundingClientRect().top<q.getBoundingClientRect().top))q.scrollTop=active.offsetTop-q.offsetTop-38;
        }});
      },
      locate(r){this.jump(isInterview(r)?'interviews':'apply');this.bucket=r.phase;this.pick(r);},
      group(r){
        if(r.phase==='upcoming'){
          const d=last(r).date;
          if(!d)return '时间待定';
          if(d<today)return '待补进展';
          return [today,dateAt(1)].includes(d)?relative(d)+'　'+dayText(d):dayText(d)+'　'+weekday(d);
        }
        return ({done:'已结束的面试',waiting:'等面试反馈',offer:'录用通知',reply:'待处理来信',sent:'等待对方回复',follow:'已到跟进时间',archive:'已结束的沟通'})[r.phase];
      },
      headline(r){
        const n=roundName(r.rounds.length);
        return ({upcoming:last(r)?.time||'待定',waiting:n+'结束',done:r.result||'待补录',offer:r.accepted?'已接受':'待决定',reply:'新来信',sent:'已投递',follow:'可跟进',archive:'已归档'})[r.phase];
      },
      tail(r){
        if(r.phase==='upcoming')return roundName(r.rounds.length);
        if(r.phase==='waiting')return dayText(last(r).date);
        return r.sources[0]||'手动添加';
      },
      perPlatform(p){
        const f=totals(this.applications.filter(r=>r.sources.includes(p)));
        return [f.已投递,f.有回复,f.进入面试,f.拿到Offer];
      },
      excludedBy(r){return this.rows.find(t=>skip(t)&&norm(t.company)===norm(r.company));},
      focusJob(r){this.mapPick=r.id;document.getElementById('job-'+r.id)?.scrollIntoView({block:'nearest'});},
      message(text,canUndo=false){
        clearTimeout(timer);
        if(!canUndo)this.undoState=null;
        this.notice=text;
        timer=setTimeout(()=>{this.notice='';this.undoState=null;},5500);
      },
      beforeChange(){this.undoState=JSON.stringify({rows:this.rows,page:this.page,selected:this.current?.id,bucket:this.bucket});},
      undo(){
        if(!this.undoState)return;
        const saved=JSON.parse(this.undoState);
        this.rows=saved.rows;this.jump(saved.page);
        this.bucket=saved.bucket;this.selected=saved.selected;
        this.message('已撤销本次修改');
      },
      applyFor(r){
        this.beforeChange();r.phase='sent';r.events.unshift(event(r.sources[0]+' 投递简历'));
        this.locate(r);this.message('已转入投递与沟通，仅本次演示有效',true);
      },
      openProfile(){this.prefsDraft={...this.prefs};this.open('profile');},
      saveProfile(){this.prefs={...this.prefsDraft};this.jump('jobs');this.message('本次预览已更新城市筛选');},
      open(name){
        this.notice='';this.error='';this.panel=name;
        this.$nextTick(()=>{
          const el=this.$refs.modal;
          if(!el.open)el.showModal();
          el.scrollTop=0;
          el.querySelector('.sheet-body')?.scrollTo(0,0);
          el.querySelector('.modal-title')?.focus({preventScroll:true});
        });
      },
      close(){this.$refs.modal.close();},
      demo(){this.page='interviews';this.bucket='upcoming';this.query='';this.platform='';this.drill=false;
        history.replaceState(null,'','#interviews');this.add();},
      add(r=null){
        this.target=r;this.fixed=!!r;this.manual=false;this.lookup='';this.from='';this.picks=r?[r.id]:[];
        this.extras=false;this.draft=blank();this.open('add');
      },
      choose(r){
        this.error='';
        if(this.picks.includes(r.id)){this.picks=this.picks.filter(id=>id!==r.id);return;}
        const match=this.selectedRows[0];
        if(match&&!same(match,r)){
          this.picks=[r.id];
          this.error='已改选该岗位。只有同一家公司的同一岗位可以合并。';
        }else this.picks.push(r.id);
      },
      useMatch(r){
        if(isInterview(r))return this.locate(r);
        this.manual=false;this.from='';this.lookup=r.company;this.picks=[r.id];this.error='';
      },
      edit(){
        const r=this.current;
        this.target=r;
        this.draft={...blank(),...last(r),phase:r.phase,result:r.result,accepted:r.accepted};
        this.open('edit');
      },
      nextRound(){this.target=this.current;this.draft=blank();this.open('next');},
      closeOutcome(){this.edit();this.draft.phase='done';this.draft.result=this.current.phase==='offer'?'我已拒绝':'';},
      linkMore(){this.target=this.current;this.from='';this.lookup='';this.picks=[];this.open('link');},
      accept(){
        if(this.current.accepted){this.edit();this.draft.phase='done';this.draft.result='已入职';}
        else{this.beforeChange();this.current.accepted=true;this.current.events.unshift(event('已接受 Offer，等待入职'));this.message('已接受 Offer，入职后可确认结束',true);}
      },
      move(phase,label){
        const r=this.current;this.beforeChange();
        r.phase=phase;r.offerEver ||= phase==='offer';
        r.events.unshift(event(label));
        this.locate(r);this.message(label,true);
      },
      merge(r,selected){
        for(const s of selected){
          if(s.id===r.id)continue;
          r.role ||= s.role;r.hr ||= s.hr;r.city ||= s.city;
          r.sources=[...new Set([...r.sources,...s.sources])];
          r.messages.push(...s.messages);
          r.events.push(...s.events);
          this.rows=this.rows.filter(item=>item.id!==s.id);
        }
        r.events.sort((a,b)=>b.stamp.localeCompare(a.stamp));
      },
      save(){
        this.error='';
        const d=this.draft;
        const adding=this.panel==='add',linking=this.panel==='link',next=this.panel==='next';
        const manual=adding&&this.manual;
        const selected=this.selectedRows;
        if((linking||(adding&&!manual))&&!selected.length){this.error='请先选择一条投递。';return;}
        if(manual&&!d.company){this.error='请填写公司名称。';return;}
        if(adding){
          const subject=manual?d:selected[0];
          const existing=this.rows.find(r=>isInterview(r)&&same(r,subject));
          if(existing){
            this.locate(existing);
            this.message('已有这份面试，可点「关联投递」补充来源');
            return;
          }
        }
        this.beforeChange();
        let r=adding?(manual?make(d.company,d.role,'',-1,'upcoming',sequence%logos.length):selected[0]):this.target;
        if(manual)this.rows.push(r);
        if(!manual&&(adding||linking))this.merge(r,selected);
        if(linking){
          r.events.unshift(event('关联投递',selected.map(x=>x.sources[0]).join('、')));
        }else{
          const previous=r.phase;
          if(next)r.events.unshift(event(roundName(r.rounds.length)+'通过',0,last(r).note));
          if(adding){
            for(let i=1;i<d.round;i++) r.rounds.push(round(blank()));
          }
          if(next||adding)r.rounds.push(round(d));
          else r.rounds[r.rounds.length-1]=round(d);
          r.phase=d.phase;r.accepted=d.phase==='offer'&&d.accepted;
          r.result=d.phase==='done'?d.result:'';
          r.offerEver ||= d.phase==='offer'||r.result==='已入职';
          const name=roundName(r.rounds.length);
          const change=({upcoming:'安排'+name,waiting:name+'结束，等待反馈',offer:r.accepted?'已接受 Offer':'收到 Offer',done:r.result})[r.phase];
          if(previous!==r.phase||adding||next||r.phase==='done')r.events.unshift(event(change));
        }
        this.locate(r);
        const added=manual||r.phase==='done'?'面试记录已保存':'面试已添加，已停止常规跟进';
        this.message(linking?'已关联，投递和聊天记录已保留':adding?added:next?'已安排下一轮，上一轮记录已保留':'进展已更新',true);
      },
    },
  });
  app.component('glyph',{props:['name'],data:()=>({glyphs}),template:'<svg class="glyph" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path :d="glyphs[name]"/></svg>'});
  app.component('mark-logo',{props:['n'],data:()=>({logos}),template:'<span class="logo" :style="{background:logos[n][0],color:logos[n][1]}" aria-hidden="true"><svg viewBox="0 0 24 24"><path :d="logos[n][2]" fill="currentColor"/></svg></span>'});
  app.component('conversation',{props:['messages'],template:'<div v-for="(m,i) in messages" :key="i" :class="{mine:m.who===\'我\'}"><small>{{ m.p }}　{{ m.who }}</small><p>{{m.text}}</p></div><p v-if="!messages.length" class="hint">暂无聊天记录。新来信会显示在这里。</p>'});
  app.mount('#app');
})();
