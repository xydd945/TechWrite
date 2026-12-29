/* Interface glyphs share a 20px grid. Only paths defined here reach the DOM. */
(function(SF){
  'use strict';
  const paths={
    deskRail:'M2 3h16v14H2ZM7 3v14',
    deskSun:'M14 10a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM10 1v2m0 14v2M1 10h2m14 0h2M3.5 3.5 5 5m10 10 1.5 1.5M3.5 16.5 5 15M15 5l1.5-1.5',
    deskFocus:'M2 7V2h5m6 0h5v5m0 6v5h-5m-6 0H2v-5',
    deskWave:'M1 11h4V5h5v10h5V9h4',
    deskBranch:'M5 2v12m10-8v1c0 4-10 3-10 7m2 2a2 2 0 1 1-4 0 2 2 0 0 1 4 0ZM17 4a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z',
    deskDock:'M2 3h16v14H2ZM2 12h16',
    deskPin:'M7 3h9l-2 3v4l3 3H4l3-3V6L5 3ZM10 13v5',
    deskPop:'M10 3H3v14h14v-7m-7 0 7-7m-5 0h5v5',
    ethPort:'M2 4h16v11h-4v2H6v-2H2ZM5 8v3m3-3v3m4-3v3m3-3v3',
    serialPort:'M2 5h16l-2 10H4ZM6 8h.1M10 8h.1M14 8h.1M8 12h.1M12 12h.1',
    pciePort:'M2 3h2v12H2m2-10h14v8H4m2 0v3h4v-3m2 0v3h4v-3M8 7h4v4H8Z',
    scopeIn:'M13.5 8a5.5 5.5 0 1 1-11 0 5.5 5.5 0 1 1 11 0ZM12 12l5.5 5.5M5.6 8h4.8M8 5.6v4.8',
    scopeOut:'M13.5 8a5.5 5.5 0 1 1-11 0 5.5 5.5 0 1 1 11 0ZM12 12l5.5 5.5M5.6 8h4.8',
    scopeDecode:'M3 4h14M3 16h14M2 10l2.5-3h4L11 10l-2.5 3h-4L2 10Zm9 0 2.5-3h3l2 3-2 3h-3Z',
    scopeMeasure:'M4 3v14M16 3v14M2 3h4m8 0h4M4 10h12M7 7l-3 3 3 3m6-6 3 3-3 3',
    scopeStep:'M4 4l9 6-9 6ZM16 4v12',
    scopeAdd:'M2 11h3V6h4v8h4v-3h5M14 4h4m-2-2v4',
    scopeSpectrum:'M2 16h16M4 13v-2m3 2V5m3 8V2m3 11V9m3 4V7',
    scopeFollow:'M3 14V6l6 4zM10 14V6l6 4zM18 4v12',
    scopeFilter:'M2 4h16l-6.5 7.5v4L8 17v-5.5Z',
    window:'M3 3h9v3M3 3v9h3M8 8h10v9H8ZM8 11h10M14.5 2.5H18V6M17.8 2.7l-4.4 4.4',
    files:'M2 5a1 1 0 0 1 1-1h5l2 2h7a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1ZM2 8.5h16',
    outline:'M4 4h13M4 10h13M4 16h13M2 4h.1M2 10h.1M2 16h.1',
    figures:'M3 3h14v14H3ZM4 14l4-4 3 3 3-4 3 3M7 6.5h.01',
    annot:'M3 3h14v11H9l-4 3v-3H3ZM6 7h8M6 10h4',
    terms:'M3 5V3h14v2M10 4v12m-3 0h6',
    registers:'M4 4h12v12H4ZM7 2v2m6-2v2m-6 12v2m6-2v2M2 7h2m12 0h2M2 13h2m12 0h2M8 8h4v4H8Z',
    annex:'M12 6l-6 6a2 2 0 0 0 3 3l7-7a4 4 0 0 0-6-6L3 9a5.5 5.5 0 0 0 8 8l6-6',
    refs:'M10 5Q7 2 2 4v12q5-2 8 1 3-3 8-1V4q-5-2-8 1v12',
    editor:'M4 2h8l4 4v12H4ZM12 2v5h4M7 10h6M7 14h4',
    terminal:'M3 5l5 5-5 5m7 0h7',
    server:'M3 2.5h14q1 0 1 1v4q0 1-1 1H3q-1 0-1-1v-4q0-1 1-1ZM3 11.5h14q1 0 1 1v4q0 1-1 1H3q-1 0-1-1v-4q0-1 1-1ZM5 5.5h.3m2.9 0h.3M5 14.5h.3m2.9 0h.3',
    power:'M10 2v7m-4-5a7 7 0 1 0 8 0',
    home:'M2 9l8-7 8 7M4 8v9h4v-5h4v5h4V8',
    key:'M17 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM10 10l-7 7m2-2 2 2m0-4 2 2',
    shield:'M10 2L3 5v4q0 6 7 9 7-3 7-9V5ZM7 10l2 2 4-4',
    parent:'M4 9l6-6 6 6M10 3v14',
    sort:'M2 5h9M2 10h6M2 15h4M14 3v14m-3-3 3 3 3-3',
    clock:'M17.5 10a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0ZM10 5v5l3.5 2',
    code:'M6 6l-4 4 4 4m8-8 4 4-4 4M12 3 8 17',
    remote:'M2 3h16v11H2ZM7 17h6m-3-3v3M6 7l2 2-2 2m4 0h3',
    agent:'M9 2q1 7 7 8-6 1-7 8-1-7-7-8 6-1 7-8ZM16 2v4m-2-2h4',
    calc:'M4 2h12v16H4ZM7 6h6M7 10h.1m2.9 0h.1m2.9 0h.1M7 14h.1m2.9 0h.1m2.9 0h.1',
    ziro:'M2 5h5v5h6v5h5M5 16a2 2 0 1 1-4 0 2 2 0 1 1 4 0ZM19 4a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z',
    hdl:'M2 11h3V5h5v10h5v-5h3',
    kb:'M7 10a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0Zm10-5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0Zm0 10a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0ZM7 9l5-3M7 11l5 3',
    git:'M7 4a2 2 0 1 1-4 0 2 2 0 0 1 4 0Zm0 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0ZM17 5a2 2 0 1 1-4 0 2 2 0 1 1 4 0ZM5 6v8m0-1c0-4 10 0 10-6',
    lock:'M4 9h12v9H4ZM6 9V6a4 4 0 0 1 8 0v3M10 12v3',
    settings:'M3 6h6m4 0h4M3 14h2m4 0h8M13 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0ZM9 14a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z',
    plus:'M3 10h14M10 3v14',
    minus:'M3 10h14',
    refresh:'M16 7a7 7 0 1 0 .4 5M16 3v4h-4',
    open:'M9 4H4a1 1 0 0 0-1 1v11a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1v-5M11 3h6v6m0-6-8 8',
    heart:'M10 17.25 3.3 10.6C-1 6.25 5.2.2 9.4 4.65L10 5.3l.65-.65C14.9.2 21 6.25 16.7 10.6Z',
    info:'M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0ZM10 9v5M10 6v.2',
    copy:'M7 7h10v10H7ZM13 4V3H3v10h1',
    paste:'M7 4H4v13h12V4h-3M7 2h6v4H7ZM7 10h6m-6 3h4',
    cut:'M8 5a3 3 0 1 1-6 0 3 3 0 1 1 6 0Zm0 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0ZM7 7l10 10M7 13 17 3',
    edit:'M13 3l4 4L7 17H3v-4ZM11 5l4 4',
    save:'M3 3h11l3 3v11H3ZM6 3v5h7V3M7 17v-5h6v5',
    trash:'M3 5h14M7 5V3h6v2M5 6l1 11h8l1-11M9 9v5m2-5v5',
    close:'M5 5l10 10M15 5 5 15',
    search:'M14 8.5a5.5 5.5 0 1 1-11 0 5.5 5.5 0 0 1 11 0ZM13 13l4 4',
    more:'M4 10h.1m6 0h.1m6 0h.1',
    pin:'M8 3h7M9 3v5l-3 4h11l-3-4V3M11.5 12v5',
    tune:'M3 5h3m4 0h7M3 15h7m4 0h3M10 5a2 2 0 1 1-4 0 2 2 0 1 1 4 0Zm4 10a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z',
    zoom:'M2.5 8V3h5M12 3h5v5M2.5 12v5h5M12 17h5v-5',
    restore:'M3 7h10v10H3ZM7 4V3h10v10h-1',
    split:'M2 4h16v12H2Zm8 0v12',
    locate:'M16 10a6 6 0 1 1-12 0 6 6 0 1 1 12 0ZM10 2v4m0 8v4m-8-8h4m8 0h4',
    run:'M6 3l11 7-11 7Z',
    pause:'M5 4h3v12H5ZM12 4h3v12h-3Z',
    add:'M10 3v14M3 10h14',
    back:'M8 4l-5 5 5 5M3 9h9q5 0 5 6',
    forward:'M12 4l5 5-5 5m5-5H8q-5 0-5 6',
    down:'M10 2v11l-4-4m4 4 4-4M3 14v3h14v-3',
    up:'M10 13V2L6 6m4-4 4 4M3 14v3h14v-3',
    check:'M3 10l5 5 9-10',
    fold:'M5 2l5 5 5-5M5 18l5-5 5 5',
    expand:'M5 7l5-5 5 5M5 13l5 5 5-5',
    link:'M8 13l-1 1a3 3 0 1 1-4-4l4-4a3 3 0 0 1 4 0m1 1 1-1a3 3 0 1 1 4 4l-4 4a3 3 0 0 1-4 0m-2-4h6',
    arrow:'M7 4l6 6-6 6',
    left:'M12 4l-6 6 6 6',
    upSmall:'M4 13l6-6 6 6',
    downSmall:'M4 7l6 6 6-6'
  };
  function icon(name){
    const ns='http://www.w3.org/2000/svg';
    const svg=document.createElementNS(ns,'svg'),path=document.createElementNS(ns,'path');
    svg.setAttribute('viewBox','0 0 20 20');
    svg.setAttribute('width','16');svg.setAttribute('height','16');
    svg.setAttribute('stroke','currentColor');svg.setAttribute('fill','none');
    svg.setAttribute('stroke-width',name==='more'?'2.8':'1.55');
    svg.setAttribute('stroke-linecap','round');svg.setAttribute('stroke-linejoin','round');
    svg.setAttribute('focusable','false');svg.setAttribute('aria-hidden','true');
    path.setAttribute('d',Object.hasOwn(paths,name)?paths[name]:paths.more);
    svg.append(path);
    return svg;
  }
  const byLabel=[
    [/自定义|设置|选项|配置|属性/,'tune'],[/最大化|适应|居中/,'zoom'],[/还原|收回/,'restore'],
    [/复制|拷贝/,'copy'],[/粘贴/,'paste'],[/剪切/,'cut'],[/删除|移除|清空|清除/,'trash'],
    [/关闭|断开|取消/,'close'],[/刷新|扫描|重载|加载|重置|重新/,'refresh'],[/查找|搜索|筛选|检索/,'search'],
    [/定位|显示|跳到|跳转/,'locate'],[/新建|新增|添加|插入|加入|放大/,'plus'],[/缩小/,'minus'],
    [/展开/,'expand'],[/折叠|收起/,'fold'],[/重命名|编辑|修改|校对/,'edit'],[/分屏|拆分|并排/,'split'],
    [/保存/,'save'],[/上传|推送/,'up'],[/下载|拉取|获取|导出/,'down'],[/连接|链接|引用/,'link'],
    [/后退|返回|撤销|上一/,'back'],[/前进|重做|下一/,'forward'],[/工程|工作区|文件夹/,'files'],
    [/打开|浮动|查看/,'open'],[/运行|综合|启动|验证/,'run'],[/提交|选择|全选/,'check']
  ];
  function forAction(item){
    if(item.glyph && Object.hasOwn(paths,item.glyph))return item.glyph;
    if(item.id==='__more')return 'more';
    const rule=byLabel.find(pair=>pair[0].test(item.label||''));
    const type=(item.id||'').split('.')[0];
    return rule?.[1] || (Object.hasOwn(paths,type)?type:null);
  }
  SF.glyph={icon,forAction};
})(window.SF=window.SF||{});
