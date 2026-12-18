'use strict';
// 宽屏和窄屏共用状态含义，分开布局以免小屏横向滚动。
function drawSettlement(compact) {
  const prefix=compact?'compact-flow':'flow';
  const colors={
    draft:['#F5F8FA','#B5C7CF','#314D5C'], waiting:['#FFF7E8','#E9BF6F','#986113'],
    accepted:['#EAF7FA','#8DCAD4','#176379'], delivered:['#EEF4FF','#A5C3F1','#29589C'],
    released:['#E5F8F0','#81CFBA','#087659'], refunded:['#F2F5F8','#B0C3CD','#3D5767'],
    disputed:['#FFF0EA','#EFB59C','#AF4E29']
  };
  const nodes={
    draft:['下单前','校验余额和限额'], waiting:['待接单','甲的积分已冻结'],
    accepted:['进行中','乙正在执行任务'], delivered:['待确认','甲核对送达凭证'],
    released:['已放款','积分转给乙'], refunded:['已退回','积分退还甲'],
    disputed:['争议中','管理端复核，继续冻结']
  };
  const w=compact?136:128, h=compact?64:86, labelSize=compact?12.5:15;
  function label(x,y,title,size=labelSize,color='#344E61',weight=500) {
    return `<text x="${x}" y="${y}" font-size="${size}" fill="${color}" font-weight="${weight}">${title}</text>`;
  }
  function node(x,y,state,width=w,height=h) {
    const [bg,stroke,color]=colors[state], [title,detail]=nodes[state];
    const middle=width/2;
    let copy=label(middle,compact?26:36,title,compact?17:21,color,700)+label(middle,compact?48:63,detail);
    if (compact && state==='disputed') {
      copy=label(middle,46,title,17,color,700)+label(middle,78,'甲、乙均可发起')+
        label(middle,102,'积分继续冻结')+label(middle,126,'由管理端复核');
    }
    return `<g transform="translate(${x} ${y})"><rect width="${width}" height="${height}" rx="${compact?9:12}" fill="${bg}" stroke="${stroke}" stroke-width="1.5"/>${copy}</g>`;
  }
  function edge(path,x,y,action,dashed=false) {
    return `<path d="${path}" fill="none" stroke="#657D8D" stroke-width="${compact?1.6:1.8}"${dashed?' stroke-dasharray="5 5"':''} marker-end="url(#${prefix}-arrow)"/>`+label(x,y,action);
  }
  const content=compact?
    node(5,5,'draft')+node(5,112,'waiting')+node(5,219,'accepted')+
    node(5,326,'delivered')+node(5,433,'released')+
    node(217,112,'refunded')+node(217,219,'disputed',136,171)+
    edge('M73 69V108',110,95,'甲下单')+edge('M73 176V215',110,202,'乙接单')+
    edge('M73 283V322',118,309,'乙提交凭证')+edge('M73 390V429',118,416,'甲确认收到')+
    edge('M141 37H213',179,25,'校验失败',true)+label(285,33,'不创建订单')+label(285,54,'不冻结积分')+
    edge('M141 144H213',179,132,'到期未接')+
    edge('M141 251H213',179,239,'发起争议')+edge('M141 358H213',179,346,'发起争议')+
    edge('M285 219V180',248,202,'裁决退回')+
    edge('M285 390V454Q285 465 274 465H145',214,453,'裁决放款')
    :
    node(6,18,'draft')+node(206,18,'waiting')+node(406,18,'accepted')+
    node(606,18,'delivered')+node(806,18,'released')+
    node(206,228,'refunded')+node(478,228,'disputed',184)+
    edge('M134 61H202',170,46,'甲下单')+edge('M334 61H402',370,46,'乙接单')+
    edge('M534 61H602',570,46,'乙提交')+label(570,87,'送达凭证')+
    edge('M734 61H802',770,46,'甲确认')+label(770,87,'已收到')+
    edge('M70 104V224',116,172,'校验失败',true)+
    label(70,264,'不创建订单',16,'#526A77')+label(70,291,'不冻结积分',16,'#526A77')+
    edge('M270 104V224',332,172,'到期无人接单')+
    '<path d="M470 104V138Q470 150 482 150H658Q670 150 670 138V104" fill="none" stroke="#657D8D" stroke-width="1.8"/>'+
    edge('M570 150V224',649,194,'任一方发起争议')+
    edge('M478 271H338',406,255,'裁决退回')+
    edge('M662 271H858Q870 271 870 259V108',766,255,'裁决放款');
  const arrowSize=compact?8:10;
  return `<svg xmlns="http://www.w3.org/2000/svg" role="img" aria-labelledby="${prefix}-title ${prefix}-desc" viewBox="0 0 ${compact?'358 502':'940 335'}" class="${compact?'flow-compact':'flow'}">
    <title id="${prefix}-title">发单端、接单端和管理端的互助单结算流程</title>
    <desc id="${prefix}-desc">甲下单后冻结积分。到期未接单自动退回。乙接单后提交送达凭证，甲确认收到后放款。进行中和待确认时双方均可发起争议，由管理端裁决退回或放款。</desc>
    <defs><marker id="${prefix}-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerUnits="userSpaceOnUse" markerWidth="${arrowSize}" markerHeight="${arrowSize}" orient="auto"><path fill="#657D8D" d="M0 0 10 5 0 10z"/></marker></defs>
    <g text-anchor="middle" font-family="Microsoft YaHei, PingFang SC, sans-serif">${content}</g>
  </svg>`;
}
function stateDiagram() {return drawSettlement(false);}
function compactDiagram() {return drawSettlement(true);}
if (typeof module!=='undefined' && module.exports) module.exports=stateDiagram;
