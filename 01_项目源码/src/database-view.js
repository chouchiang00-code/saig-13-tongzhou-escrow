'use strict';
// 页面上的数值来自当前账本的事务快照，全库检查与备份另列执行时间和范围。
function databaseView(v,u) {
  const b=v.book,s=v.storage;
  const exportButton=`<button class="btn secondary" data-action="db-export">${icon('download',17)}导出当前账本</button>`;
  if(Store.local) return `<section class="panel db-card db-offline">
    <div class="db-heading">${icon('book',22)}<h2>当前使用浏览器离线账本</h2></div>
    <p>「${escapeText(b.title)}」的 ${b.orders.length} 笔订单和 ${b.events.length} 条操作记录保存在本浏览器的 IndexedDB 中，未连接 SQLite。</p>
    <h3>把当前账本带到数据库版</h3>
    <ol><li>导出当前账本，妥善保管含凭证的 JSON 文件。</li><li>运行「启动沙盒.cmd」，打开新地址中的管理端。</li><li>进入「数据库」，选择「导入为新账本」。原离线账本保持不变。</li></ol>
    ${exportButton}
  </section>`;
  const source=({demo:'内置示例',lab:'内置练习',new:'手动新建',legacy:'旧版迁移',import:'文件导入'})[s.source];
  const records=[['订单','orders'],['操作记录','events'],['积分分录','entries'],['图片凭证','attachments']];
  const result=u.dbReport;
  const backup=u.dbBackup;
  const info=result?`<div class="db-result" role="status"><b>${icon('checked',16)}全库核查通过</b>
      <span>${E.beijingTime(result.at)} · ${num(result.books)} 本账 · ${num(result.orders)} 笔订单 · ${num(result.entries)} 条分录</span></div>`:'';
  const copy=backup?`<div class="db-result" role="status"><b>${icon('checked',16)}备份已验证 · ${num(Math.ceil(backup.bytes/1024))} KB</b>
      <code>data/backups/${escapeText(backup.name)}</code></div>`:'';
  return `<section class="db-summary" aria-label="当前数据库">
    <div class="db-id">
      <div>${icon('database',23)}<strong>SQLite ${escapeText(s.sqlite)}</strong></div>
      <span>库编号 ${escapeText(s.instance.slice(0,8))} · 结构 v${s.schema}</span>
      <code>data/${escapeText(s.file)}</code>
    </div>
    <div class="panel db-stats">
      <div class="db-heading"><h2>${escapeText(b.title)}</h2><span>${source} · 最近写入 ${E.beijingTime(s.savedAt)}</span></div>
      <div class="db-counts">${records.map(([label,id])=>`<div><small>${label}</small><strong class="amt">${num(s.counts[id])}</strong></div>`).join('')}</div>
    </div>
  </section>
  <div class="db-body">
    <section class="panel db-card db-posted">
      <div class="db-heading"><h2>当前账本核对</h2><span class="db-ok">${icon('checked',16)}差额 ${num(s.difference)} 积分</span></div>
      <p>按期初 ${num(b.opening)} 积分和每条分录独立复算，逐项比对账户余额。</p>
      <table aria-label="账户余额与分录复算"><thead><tr><th>账户</th><th>账户余额</th><th>分录复算</th><th>差额</th></tr></thead>
        <tbody>${Object.entries(E.ACCOUNT).map(([code,name])=>`<tr><th scope="row">${name}</th><td>${num(b.balances[code])}</td><td>${num(s.posted[code])}</td><td class="plus">${num(b.balances[code]-s.posted[code])}</td></tr>`).join('')}</tbody>
      </table>
      <div class="db-foot"><span>冻结 ${num(b.balances.frozen)} = 待接单 ${num(s.waiting)} + 已接未结 ${num(s.pending)}</span>
        <span>累计退回 ${num(s.returned)} 积分，已计入甲可用余额。</span></div>
      <button class="textbtn" data-action="nav" data-id="ledger">查看积分流水 ${icon('right',15)}</button>
    </section>
    <section class="panel db-card db-actions">
      <h2>全库检查与备份</h2>
      <p>检查文件完整性、外键、凭证及所有账本的流水。备份包含全部账本和图片，生成后自动复核。</p>
      <div class="actions"><button class="btn primary" data-action="db-check">${icon('shield',17)}核查数据库</button>
        <button class="btn secondary" data-action="db-backup">${icon('database',17)}备份数据库</button></div>
      ${info}${copy}
      <div class="db-transfer"><h2>单本迁移</h2>
        <p>使用同舟 JSON 文件，导入时另建账本。相同文件重复导入会打开已有副本。请妥善保管含凭证的文件。</p>
        <div class="actions">${exportButton}<button class="btn secondary" data-action="db-import">${icon('upload',17)}导入为新账本</button>
        <input id="import-file" hidden type="file" accept=".json,application/json" aria-label="选择同舟账本文件"></div>
      </div>
      <div class="db-status" role="status" aria-live="polite"></div>
    </section>
  </div>
  <div class="db-caption">${icon('info',16)}<span>时间按北京时间显示，最近写入和全库检查使用本机实际时间。默认在运行目录的 data 文件夹保存，恢复命令见 README.md。</span></div>`;
}
