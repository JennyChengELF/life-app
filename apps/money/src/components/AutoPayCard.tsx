import type { Account, MoneySnapshot } from '@life/db';
import { accountLabel, autoPayCheck, fmtMoney, todayKey } from '@life/db';

const shortDate = (date: string) => `${Number(date.slice(5, 7))}/${Number(date.slice(8))}`;

/** 銀行帳戶明細：餘額夠不夠扣信用卡（2026-12-24 使用者確認，待調整 #67） */
export function AutoPayCard({ snap, acc, onOpenAccount }: { snap: MoneySnapshot; acc: Account; onOpenAccount: (name: string) => void }) {
  const check = autoPayCheck(snap, acc, todayKey());
  if (!check) return null;
  const money = (n: number) => fmtMoney(n, acc.currency);
  return (
    <section className="card autopay">
      <h2>信用卡自動扣款</h2>
      {check.cards.map(({ card, periods, billed, unbilled, unbilledPending }) => (
        <button className="stmt-row" key={card.id} onClick={() => onOpenAccount(card.name)}>
          <span className="grow">
            {accountLabel(card)}
            {periods.map((p) => (
              <small className={p.amount == null ? 'warn-text' : 'muted'} key={p.closeDate}>
                {shortDate(p.closeDate)} 結帳{p.dueDate && `・${shortDate(p.dueDate)} 繳款`}・{p.amount == null ? '還沒填應繳金額' : money(p.amount)}
              </small>
            ))}
            <small className="muted">
              未出帳消費 {unbilled == null ? '無法計算（沒設結帳日）' : money(unbilled)}
              {unbilledPending > 0 && `，另有 ${unbilledPending} 筆外幣未補台幣`}
            </small>
          </span>
          <span className="num">{periods.length && periods.every((p) => p.amount == null) ? '金額未填' : billed > 0 ? money(billed) : '無待扣'}</span>
        </button>
      ))}
      <dl>
        <div><dt>目前餘額</dt><dd className="num">{check.balance == null ? '沒設期初餘額' : money(check.balance)}</dd></div>
        <div><dt>待扣合計（已出帳未繳）</dt><dd className="num">{money(check.total)}</dd></div>
        {check.after != null && <div><dt>預計扣款後餘額</dt><dd className={`num ${check.after < 0 ? 'amt-out' : ''}`}><b>{money(check.after)}</b></dd></div>}
      </dl>
      {check.shortage > 0 && <p className="msg warn">餘額不足，還要補 {money(check.shortage)}{check.nextDue && `（最早 ${shortDate(check.nextDue)} 繳款）`}</p>}
      {check.unknown > 0 && <p className="hint">有 {check.unknown} 期還沒填應繳金額，沒有算進待扣合計；到該卡的「帳單對帳」填好後會重新計算。</p>}
      {check.balance == null && <p className="hint">在「修改帳戶」填期初餘額後，才能判斷夠不夠扣。</p>}
      <p className="hint">未出帳消費只供參考，不算進待扣合計。</p>
    </section>
  );
}
