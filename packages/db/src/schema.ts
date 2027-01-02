/**
 * 試算表結構：每個 APP 一個試算表檔案（file），檔案內每張工作表是一個資料表（table）。
 * 第一列是欄位名稱（英文），APP 依欄位名稱找欄位，所以使用者調整欄位順序也沒關係。
 */

/**
 * 2：喝水紀錄加「drink」、新增飲品清單（2026-11-17）
 * 3：體重表 healthWeights 改名為身體量測 healthBodyMeasurements 並加上身體組成欄位；新增偶爾量測、健康設定（2026-11-17）
 * 4：新增血壓、血糖、體溫（2026-11-17）
 * 5：新增健檢 / 檢驗：報告、檢驗項目、檢驗結果（2026-11-17）
 * 6：新增排便 APP、綜合 APP 的試算表（2026-11-18）
 * 7：新增記帳 APP 的試算表（帳戶、分類、交易、明細）；綜合加人物、機構（2026-11-18）
 * 8：交易加分店、帳單名稱；帳戶加國外交易手續費率；機構加國外（2026-11-18）
 * 9：新增預算、預算分配；交易加快速輸入的分類、預算（2026-11-18）
 * 10：新增定存單；帳戶加卡號 / 帳號後幾碼（2026-11-18）
 * 11：新增帳單、帳單明細、盤點；交易加入帳日、繳哪一期（2026-11-18）
 * 12：新增行事曆 APP（群組、行程、設定）（2026-11-20）
 * 13：新增生理期 APP、健康共用身體狀況（2026-11-20）
 * 14：身體量測增加時段分類（起床後、日間、睡前）（2026-11-21）
 * 15：血糖增加餐別（早餐、午餐、晚餐、其他）（2026-11-22）
 * 16：共用人物增加選填姓名（2026-11-25）
 * 17：共用標籤、記帳交易新增標籤 id（2026-11-25）
 * 19：共用人物增加國曆／農曆生日、祭日與聯繫狀態（2026-11-25）
 * 20：新增用藥記錄 APP（2026-11-26）
 * 21：新增子彈筆記 APP（2026-11-26）
 * 22：子彈筆記與行事曆連動（2026-11-26）
 * 25：記帳外幣收支可另存手動輸入的匯率（2026-12-04）
 * 26：健康檢驗項目新增分類（2026-12-04）
 * 27：如廁無特殊觀察獨立保存，舊 symptoms 欄只供相容讀取（2026-12-05）
 * 28：綜合人物群組、自訂資訊及人物關係（2026-12-10）
 * 29：投資合併記帳暫存待同步的時間、店家與明細預算（2026-12-11）
 * 30：投資改用 investEvents 補登，移除舊貼上區（2026-12-13）
 */
// 31：生活隨記獨立試算表（2026-12-13）
// 32：記帳帳戶新增是否列入每月對帳清單（2026-12-16）
// 33：投資現金股利保存產生記帳時的匯費分類（2026-12-16）
// 36：效期追蹤獨立試算表（2026-12-22）
// 37：效期追蹤與記帳雙向連動（2026-12-23）
// 38：信用卡可指定自動扣款帳戶（2026-12-24）
// 39：使用追蹤獨立試算表，記帳明細可連到物品（2026-12-24）
// 42：股票手續費折讓連到原交易；券商機構保存預設交割帳戶與折讓比例（2026-12-29）
// 43：投資計畫、計畫期別，投資交易可歸入計畫（2026-12-29）
// 44：股票抽籤；標的可不納入一般投資統計，中籤買進記下所屬抽籤（2026-12-29）
// 45：標的可指定股利入帳帳戶（2026-12-29）
// 46：共用人物可記認識日期（2026-12-30）
// 47：生活隨記可記時間與情緒，新增情緒清單（2026-12-30）
// 48：生活隨記可記地點、自訂快捷符號；店家／機構新增「地點」類別（2026-12-30）
export const SCHEMA_VERSION = 53;

export type ColType = 'datetime' | 'date' | 'number' | 'text' | 'bool' | 'any';

export interface ColumnDef {
  name: string;
  type: ColType;
  /** 給「說明」工作表看的中文說明 */
  label: string;
  /** 舊欄若仍存在就讀取；新建、補欄及「說明」不再加入這個欄位。 */
  legacyRead?: boolean;
}

export type FileKey = 'water' | 'health' | 'bowel' | 'hub' | 'money' | 'calendar' | 'period' | 'meds' | 'bujo' | 'invest' | 'notes' | 'expiry' | 'usage';

export interface FileDef {
  /** 試算表檔名（不加版本號） */
  title: string;
  /** APP 改名以前使用的檔名；只用來找回及一次性改名，不影響使用者自行取的名稱 */
  formerTitles?: string[];
  description: string;
}

export const FILES: Record<FileKey, FileDef> = {
  water: { title: '生活APP-喝水', description: '喝水 APP 的資料：喝水紀錄、每日目標、常用杯子、設定' },
  health: { title: '生活APP-健康', description: '健康 APP 的資料：身體量測（體重、體脂⋯⋯）、血壓、血糖、體溫、健檢 / 檢驗、偶爾量測（身高、圍度⋯⋯）、設定' },
  bowel: {
    title: '生活APP-廁所大事',
    formerTitles: ['生活APP-排便'],
    description: '「廁所大事」APP 的資料：排便紀錄、設定',
  },
  hub: { title: '生活APP-綜合', description: '綜合 APP（首頁）的資料：設定、人物、機構（銀行、商店⋯⋯）' },
  money: { title: '生活APP-記帳', description: '記帳 APP 的資料：帳戶、分類、交易（一次付款 / 收款 / 轉帳）、明細（支出、收入、他欠我 / 我欠他、還款）、設定' },
  calendar: { title: '生活APP-行事曆', description: '行事曆 APP 的資料：群組、行程（含旅遊主行程與細項）、設定' },
  period: { title: '生活APP-生理期', description: '生理期 APP 的資料：經期起訖、每日出血、預測與提醒設定' },
  meds: { title: '生活APP-用藥記錄', description: '藥品、保健品、批次、補貨、服用紀錄和常用組合' },
  bujo: { title: '生活APP-子彈筆記', description: '一般待辦、每週待辦排程與各次完成紀錄' },
  invest: { title: '生活APP-投資', description: '投資標的、交易、基金換購、保單基金、股利及估值' },
  notes: { title: '生活APP-生活隨記', description: '生活隨記、相關人物與關注日期' },
  expiry: { title: '生活APP-效期追蹤', description: '物品、會員及訂閱的效期、商品標籤與分類提醒' },
  usage: { title: '生活APP-使用追蹤', description: '耐用物品的使用時間、成本與結束紀錄' },
};

export interface TableDef {
  file: FileKey;
  /** 以前的表名：試算表裡有舊名稱的工作表時，自動改成新名稱（資料保留） */
  formerNames?: string[];
  description: string;
  columns: ColumnDef[];
}

const systemCols: ColumnDef[] = [
  { name: 'id', type: 'text', label: '系統編號（APP 自動填，請勿修改）' },
  { name: 'createdAt', type: 'datetime', label: '建立時間（APP 自動填）' },
  { name: 'updatedAt', type: 'datetime', label: '最後修改時間（APP 自動填）' },
  { name: 'deletedAt', type: 'datetime', label: '刪除時間（有值代表已刪除；APP 自動填）' },
];

// （2026-12-13 使用者決定：移除舊貼上區，交易直接補在 investEvents。）
export const RETIRED_INVEST_PASTE_SHEETS = [
  'investPaste', 'investPasteStockBuy', 'investPasteStockSell', 'investPasteFundBuy',
  'investPasteFundRedeem', 'investPasteStockDividend', 'investPasteFundDividend', 'investPasteStockShares',
] as const;

export const TABLES = {
  usageItems: {
    file: 'usage', description: '一件物品一列。可直接新增，填 name、purchaseDate 即可。',
    columns: [
      { name: 'name', type: 'text', label: '物品名稱（必填）' },
      { name: 'categoryPath', type: 'text', label: '分類（選填；例：3C / 電腦）' },
      { name: 'purchaseDate', type: 'date', label: '購買 / 取得日期（必填）' },
      { name: 'startDate', type: 'date', label: '開始使用日（選填；空白 = 取得日期）' },
      { name: 'price', type: 'number', label: '沒有記帳的金額（選填；已連結的記帳會另外加上）' },
      { name: 'currency', type: 'text', label: '幣別（空白 = TWD）' },
      { name: 'note', type: 'text', label: '備註' },
      { name: 'endDate', type: 'date', label: '結束使用日（空白 = 使用中）' },
      { name: 'endReason', type: 'text', label: '結束原因（選填）' },
      { name: 'soldAmount', type: 'number', label: '賣出金額（選填，會從成本扣掉）' },
      { name: 'soldCurrency', type: 'text', label: '賣出金額的幣別' },
      { name: 'categoryId', type: 'text', label: '記帳分類編號（APP 維護）' },
      { name: 'moneyAmounts', type: 'text', label: '已連結記帳的金額（APP 維護）' },
      { name: 'moneyCount', type: 'number', label: '已連結的記帳明細數（APP 維護）' },
      { name: 'moneyOrigin', type: 'text', label: '從記帳帶入的原始內容（APP 維護）' },
      { name: 'edited', type: 'bool', label: '曾手動調整（APP 維護）' },
      { name: 'createdVia', type: 'text', label: '輸入來源（usage、money 或 sheet）' },
      ...systemCols,
    ],
  },
  expiryBatches: {
    file: 'expiry', description: '一盒、一包、一份或一個會員期間一列；效期可留空待補。',
    columns: [
      { name: 'recordDate', type: 'date', label: '取得日期（必填）' },
      { name: 'name', type: 'text', label: '顯示名稱' },
      { name: 'customName', type: 'text', label: '自訂名稱（選填）' },
      { name: 'categoryId', type: 'text', label: '記帳分類編號（APP 維護）' },
      { name: 'categoryPath', type: 'text', label: '完整記帳分類路徑（選填）' },
      { name: 'categoryInactive', type: 'bool', label: '分類已停用或刪除（APP 維護）' },
      { name: 'productTagId', type: 'text', label: '商品標籤編號（選填）' },
      { name: 'productTagSnapshot', type: 'text', label: '結束時的商品標籤名稱' },
      { name: 'expiryDate', type: 'date', label: '有效期限（年月以月底保存，可留白）' },
      { name: 'expiryPrecision', type: 'text', label: '日期精度（day 或 month）' },
      { name: 'quantity', type: 'number', label: '每盒或每包數量（選填）' },
      { name: 'unit', type: 'text', label: '數量單位（選填）' },
      { name: 'kind', type: 'text', label: '實體物品、會員／訂閱或留白' },
      { name: 'endedDate', type: 'date', label: '結束日期（APP 維護）' },
      { name: 'endReason', type: 'text', label: '結束原因（APP 維護）' },
      { name: 'note', type: 'text', label: '備註與效期修正、延長紀錄' },
      { name: 'amount', type: 'number', label: '此份的金額（選填）' },
      { name: 'currency', type: 'text', label: '幣別（預設 TWD）' },
      { name: 'nameSnapshot', type: 'text', label: '結束時顯示名稱' },
      { name: 'categoryPathSnapshot', type: 'text', label: '結束時完整分類名稱' },
      { name: 'moneyTransactionId', type: 'text', label: '主要記帳交易編號（APP 維護）' },
      { name: 'moneyLineId', type: 'text', label: '主要記帳明細編號（APP 維護）' },
      { name: 'expiryGroupId', type: 'text', label: '效期群組編號（APP 維護）' },
      { name: 'sourceSlot', type: 'number', label: '群組內批次序號（APP 維護）' },
      { name: 'sourceCount', type: 'number', label: '來源記帳份數（APP 維護）' },
      { name: 'sourceAmounts', type: 'text', label: '來源總金額及幣別（APP 維護）' },
      { name: 'amountParts', type: 'text', label: '多幣別分攤金額（APP 維護）' },
      { name: 'createdVia', type: 'text', label: '輸入來源（expiry 或 sheet）' },
      ...systemCols,
    ],
  },
  expiryProductTags: {
    file: 'expiry', description: '同款商品分組標籤。',
    columns: [
      { name: 'name', type: 'text', label: '商品標籤名稱' },
      { name: 'sort', type: 'number', label: '管理頁排序' },
      { name: 'createdVia', type: 'text', label: '輸入來源' }, ...systemCols,
    ],
  },
  expiryReminderRules: {
    file: 'expiry', description: '各記帳分類的提前提醒天數。',
    columns: [
      { name: 'categoryId', type: 'text', label: '記帳分類編號' },
      { name: 'categoryPath', type: 'text', label: '完整記帳分類路徑' },
      { name: 'days', type: 'number', label: '提前天數（0 代表到期當天）' },
      { name: 'createdVia', type: 'text', label: '輸入來源' }, ...systemCols,
    ],
  },
  expirySettings: {
    file: 'expiry', description: '效期追蹤設定。',
    columns: [
      { name: 'key', type: 'text', label: '設定名稱' },
      { name: 'value', type: 'number', label: '設定值' },
      { name: 'createdVia', type: 'text', label: '輸入來源' }, ...systemCols,
    ],
  },
  lifeNotes: {
    file: 'notes', description: '一筆隨記一列。直接補登填 date，再填 content 或 moods 其中一項，回 APP 重新整理。',
    columns: [
      { name: 'date', type: 'date', label: '記下或發生的日期（必填）' },
      { name: 'content', type: 'text', label: '隨記內容（有填情緒時可空白）' },
      { name: 'details', type: 'text', label: '補充（選填）' },
      { name: 'tagIds', type: 'text', label: '共用標籤編號，以逗號分隔（選填）' },
      { name: 'createdVia', type: 'text', label: '輸入來源（notes 或 sheet）' },
      ...systemCols,
      { name: 'time', type: 'text', label: '時間（選填，24 小時，如 14:30）' },
      { name: 'moods', type: 'text', label: '情緒（選填；填情緒清單裡的名稱，多個用頓號或逗號分開，例：開心、滿足）' },
    ],
  },
  lifeNoteMoods: {
    file: 'notes', description: '情緒清單，一列一種情緒。改名請在 APP 的「更多 → 情緒設定」，舊紀錄才會跟著改。',
    columns: [
      { name: 'name', type: 'text', label: '情緒名稱（必填，不可重複）' },
      { name: 'kind', type: 'text', label: '分類（正向／中性／負向）' },
      { name: 'sort', type: 'number', label: '同分類內的排序（選填，數字越小越前面）' },
      { name: 'archived', type: 'bool', label: '停用（TRUE = 新增時不出現，舊紀錄保留）' },
      { name: 'formerNames', type: 'text', label: '改名前的名稱（APP 維護）' },
      ...systemCols,
    ],
  },
  lifeNotePeople: {
    file: 'notes', description: '一筆隨記與一位人物一列。',
    columns: [
      { name: 'noteId', type: 'text', label: '隨記編號（lifeNotes.id）' },
      { name: 'personId', type: 'text', label: '共用人物編號（hubPeople.id）' },
      { name: 'mentions', type: 'text', label: '句內提及位置及原文（APP 維護，可空白）' },
      ...systemCols,
    ],
  },
  lifeNotePlaces: {
    file: 'notes', description: '一筆隨記與一個地點一列。地點是綜合的店家／機構。',
    columns: [
      { name: 'noteId', type: 'text', label: '隨記編號（lifeNotes.id）' },
      { name: 'placeId', type: 'text', label: '店家／機構編號（hubOrganizations.id）' },
      { name: 'mentions', type: 'text', label: '句內提及位置及原文（APP 維護，可空白）' },
      ...systemCols,
    ],
  },
  lifeNoteSettings: {
    file: 'notes', description: '生活隨記設定。',
    columns: [
      { name: 'key', type: 'text', label: '設定名稱（personSymbol = 人物快捷符號、placeSymbol = 地點快捷符號）' },
      { name: 'value', type: 'text', label: '設定值' },
      ...systemCols,
    ],
  },
  lifeNoteDates: {
    file: 'notes', description: '一個關注日期或區間一列。',
    columns: [
      { name: 'noteId', type: 'text', label: '隨記編號（lifeNotes.id）' },
      { name: 'startDate', type: 'date', label: '開始日期（必填）' },
      { name: 'endDate', type: 'date', label: '結束日期（單日留空）' },
      { name: 'focusText', type: 'text', label: '關注事項短句（選填）' },
      { name: 'originalDateText', type: 'text', label: '原始日期描述（選填）' },
      ...systemCols,
    ],
  },
  investAssets: {
    file: 'invest', description: '同一代號與保管帳戶的持有部位；代號請以文字輸入。',
    columns: [
      { name: 'symbol', type: 'text', label: '標的代號' },
      { name: 'name', type: 'text', label: '標的名稱' },
      { name: 'kind', type: 'text', label: '類型待補／股票／基金／保單基金（pending / stock / fund / policy）' },
      { name: 'account', type: 'text', label: '券商或保單名稱' },
      { name: 'currency', type: 'text', label: '計價幣別' },
      { name: 'market', type: 'text', label: '交易所或市場' },
      { name: 'quoteUrl', type: 'text', label: '公開淨值來源' },
      { name: 'quote', type: 'number', label: '最新價格或淨值' },
      { name: 'quoteDate', type: 'date', label: '估值日期' },
      { name: 'quoteSource', type: 'text', label: '估值來源' },
      { name: 'quoteFx', type: 'number', label: '估值用台幣匯率' },
      { name: 'quoteFxDate', type: 'date', label: '估值匯率日期' },
      { name: 'excludeStats', type: 'bool', label: '不納入一般投資統計' },
      { name: 'dividendAccountId', type: 'text', label: '股利入帳帳戶編號（moneyAccounts.id，選填）' },
      ...systemCols,
    ],
  },
  investEvents: {
    file: 'invest', description: '每筆投資動作一列。可直接貼值補登：填交易種類（如 buy、sell、dividend）、標的編號及成交日或入帳日，回 APP 重新整理補齊空白。',
    columns: [
      { name: 'kind', type: 'text', label: '交易種類' },
      { name: 'asset', type: 'text', label: '標的編號' },
      { name: 'tradeDate', type: 'date', label: '成交／實際價格／換出日期' },
      { name: 'cashDate', type: 'date', label: '銀行扣款／入帳日期' },
      { name: 'secondAsset', type: 'text', label: '換入的基金編號' },
      { name: 'secondDate', type: 'date', label: '換入日期' },
      { name: 'exDate', type: 'date', label: '除權息日' },
      { name: 'quantity', type: 'number', label: '股數或單位數' },
      { name: 'price', type: 'number', label: '成交價格或淨值' },
      { name: 'secondQuantity', type: 'number', label: '換入單位數' },
      { name: 'secondPrice', type: 'number', label: '換入淨值' },
      { name: 'originalAmount', type: 'number', label: '原幣成交／分配金額' },
      { name: 'secondAmount', type: 'number', label: '換入金額（換入幣別）' },
      { name: 'cashAmount', type: 'number', label: '實收／實扣金額' },
      { name: 'cashCurrency', type: 'text', label: '實扣／實收幣別' },
      { name: 'fx', type: 'number', label: '每單位原幣的台幣金額（換購則為換入幣別）' },
      { name: 'fee', type: 'number', label: '手續費或匯費（原幣）' },
      { name: 'tax', type: 'number', label: '交易稅或扣繳稅（原幣）' },
      { name: 'healthFee', type: 'number', label: '二代健保補充保費' },
      { name: 'externalFee', type: 'number', label: '換購時從銀行另扣的手續費' },
      { name: 'eligible', type: 'number', label: '通知單上的符合配發資格股數' },
      { name: 'perUnit', type: 'number', label: '每股／單位配息金額或每股配發股數' },
      { name: 'cashAccount', type: 'text', label: '記帳收付款帳戶' },
      { name: 'category', type: 'text', label: '記帳分類完整路徑' },
      { name: 'moneyId', type: 'text', label: '記帳交易編號（APP 管理）' },
      { name: 'moneyMode', type: 'text', label: '連動方式（APP 管理）' },
      { name: 'pending', type: 'bool', label: '待同步（APP 管理）' },
      { name: 'removePending', type: 'bool', label: '待同步刪除（APP 管理）' },
      { name: 'note', type: 'text', label: '補充備註' },
      ...systemCols,
      { name: 'feeCurrency', type: 'text', label: '另列手續費幣別（空白沿用標的計價幣別）' },
      { name: 'fxSource', type: 'text', label: '交易匯率來源（空白為手填）' },
      { name: 'fxDate', type: 'date', label: '參考匯率報價日期' },
      { name: 'cashBatchDetails', type: 'text', label: '合併記帳待同步資料（APP 管理）' },
      { name: 'dividendFeeCategory', type: 'text', label: '產生現金股利記帳時的匯費分類（APP 管理）' },
      { name: 'sourceEvent', type: 'text', label: '手續費折讓所屬的原股票交易編號（investEvents.id）' },
      { name: 'planId', type: 'text', label: '所屬投資計畫（investPlans.seriesId）' },
      { name: 'planPeriodId', type: 'text', label: '所屬計畫期別（investPlanPeriods.id）' },
      { name: 'lotteryId', type: 'text', label: '由股票抽籤建立時的抽籤編號（investLotteries.id）' },
    ],
  },
  investPlans: {
    file: 'invest', description: '投資計畫的設定歷史；修改會新增版本，保留過往期別。建議在 APP 裡新增。',
    columns: [
      { name: 'seriesId', type: 'text', label: '計畫編號（同一計畫的各版本相同）' },
      { name: 'effectiveDate', type: 'date', label: '設定生效日' },
      { name: 'name', type: 'text', label: '計畫名稱' },
      { name: 'mode', type: 'text', label: '定期定額 regular／定額不定期 flexible' },
      { name: 'asset', type: 'text', label: '投資標的編號（investAssets.id）' },
      { name: 'amount', type: 'number', label: '每次預計投入本金' },
      { name: 'fee', type: 'number', label: '預計手續費（另加）' },
      { name: 'currency', type: 'text', label: '預計金額的幣別' },
      { name: 'accountId', type: 'text', label: '扣款帳戶編號（moneyAccounts.id，選填）' },
      { name: 'cycle', type: 'text', label: '週期（weekly / monthly / months / yearly / days）' },
      { name: 'weekdays', type: 'text', label: '每週的星期（0 為星期日，以分號分隔）' },
      { name: 'monthDays', type: 'text', label: '每月的日期（以分號分隔）' },
      { name: 'every', type: 'number', label: '間隔的月數或天數' },
      { name: 'startDate', type: 'date', label: '開始日期' },
      { name: 'endDate', type: 'date', label: '結束日期（選填）' },
      { name: 'remindDays', type: 'number', label: '提前幾天提醒' },
      { name: 'condition', type: 'text', label: '券商買進條件（定額不定期）' },
      { name: 'note', type: 'text', label: '備註' },
      { name: 'paused', type: 'bool', label: '暫停' },
      ...systemCols,
    ],
  },
  investPlanPeriods: {
    file: 'invest', description: '已處理或曾處理的計畫期別；實際買進以 investEvents.planPeriodId 連結。',
    columns: [
      { name: 'seriesId', type: 'text', label: '計畫編號' },
      { name: 'planId', type: 'text', label: '原設定版本編號' },
      { name: 'dueDate', type: 'date', label: '原定扣款日' },
      { name: 'skipped', type: 'bool', label: '跳過本期' },
      ...systemCols,
    ],
  },
  investLotteries: {
    file: 'invest', description: '股票抽籤：申購、扣款、開獎、退款與股票入帳。建議在 APP 裡新增。',
    columns: [
      { name: 'asset', type: 'text', label: '股票標的編號（investAssets.id）' },
      { name: 'broker', type: 'text', label: '券商' },
      { name: 'accountId', type: 'text', label: '扣款帳戶編號（moneyAccounts.id）' },
      { name: 'price', type: 'number', label: '申購單價' },
      { name: 'shares', type: 'number', label: '申購股數' },
      { name: 'applyFee', type: 'number', label: '預計申購手續費' },
      { name: 'noticeFee', type: 'number', label: '預計中籤通知費' },
      { name: 'openDate', type: 'date', label: '申購開始日' },
      { name: 'closeDate', type: 'date', label: '申購截止日' },
      { name: 'appliedDate', type: 'date', label: '實際申購日' },
      { name: 'chargeDue', type: 'date', label: '預計扣款日' },
      { name: 'chargedDate', type: 'date', label: '實際扣款日' },
      { name: 'chargedPrincipal', type: 'number', label: '實際扣款價款' },
      { name: 'chargedApplyFee', type: 'number', label: '實際扣款申購手續費' },
      { name: 'chargedNoticeFee', type: 'number', label: '實際扣款中籤通知費' },
      { name: 'drawDate', type: 'date', label: '抽籤日' },
      { name: 'outcome', type: 'text', label: '結果（won 中籤／lost 未中籤／invalid 不合格／abandoned 放棄／chargeFailed 扣款失敗；空白為未確認）' },
      { name: 'resultDate', type: 'date', label: '確認結果日期' },
      { name: 'invalidReason', type: 'text', label: '不合格原因' },
      { name: 'refundDue', type: 'date', label: '預計退款日' },
      { name: 'refundedDate', type: 'date', label: '實際退款日' },
      { name: 'refundAccountId', type: 'text', label: '退款帳戶編號（空白同扣款帳戶）' },
      { name: 'refundedPrincipal', type: 'number', label: '實際退回價款' },
      { name: 'refundedApplyFee', type: 'number', label: '實際退回申購手續費' },
      { name: 'refundedNoticeFee', type: 'number', label: '實際退回中籤通知費' },
      { name: 'listingDue', type: 'date', label: '預計股票入帳日' },
      { name: 'listedDate', type: 'date', label: '實際股票入帳日' },
      { name: 'listedShares', type: 'number', label: '實際入帳股數' },
      { name: 'listedPrincipal', type: 'number', label: '入帳股票價款' },
      { name: 'note', type: 'text', label: '備註' },
      { name: 'chargeMoneyId', type: 'text', label: '扣款對應的記帳交易編號（APP 管理）' },
      { name: 'chargeMoneyMode', type: 'text', label: '扣款記帳方式 generated／linked（APP 管理）' },
      { name: 'chargePending', type: 'bool', label: '扣款記帳待同步（APP 管理）' },
      { name: 'refundMoneyId', type: 'text', label: '退款對應的記帳交易編號（APP 管理）' },
      { name: 'refundMoneyMode', type: 'text', label: '退款記帳方式 generated／linked（APP 管理）' },
      { name: 'refundPending', type: 'bool', label: '退款記帳待同步（APP 管理）' },
      { name: 'cashDraft', type: 'text', label: '待同步的記帳內容（APP 管理）' },
      { name: 'removePending', type: 'bool', label: '刪除待完成（APP 管理）' },
      ...systemCols,
    ],
  },
  investMarketQuotes: {
    file: 'invest', description: '公開股價查詢公式（由 APP 維護）。',
    columns: [
      { name: 'ticker', type: 'text', label: '交易所和股票代號' },
      { name: 'price', type: 'number', label: '價格' },
      { name: 'priceDate', type: 'date', label: '報價日期' },
    ],
  },
  investFundQuotes: {
    file: 'invest', description: '公開基金來源的試算表備援查詢（由 APP 維護）。首次外部資料查詢可能需在試算表允許存取。',
    columns: [
      { name: 'key', type: 'text', label: '公開來源及基金級別對照' },
      { name: 'value', type: 'text', label: '公開淨值與日期' },
    ],
  },
  bujoTasks: {
    file: 'bujo', description: '一次性待辦；開始日和到期日均含當天。',
    columns: [
      { name: 'title', type: 'text', label: '待辦名稱' },
      { name: 'note', type: 'text', label: '備註（選填）' },
      { name: 'place', type: 'text', label: '手動輸入的地點（選填）' },
      { name: 'organizationId', type: 'text', label: '共用機構編號（選填）' },
      { name: 'peopleIds', type: 'text', label: '共用人物編號，以逗號分隔' },
      { name: 'startDate', type: 'date', label: '開始日' },
      { name: 'dueDate', type: 'date', label: '到期日' },
      { name: 'completedDate', type: 'date', label: '實際完成日（空白代表未勾選）' },
      { name: 'tagIds', type: 'text', label: '共用標籤編號，以逗號分隔' },
      ...systemCols,
    ],
  },
  bujoSchedules: {
    file: 'bujo', description: '每週待辦排程歷史；APP 修改或停用時新增一列，原列保留。',
    columns: [
      { name: 'seriesId', type: 'text', label: '同一重複待辦的編號（APP 自動填）' },
      { name: 'title', type: 'text', label: '待辦名稱' },
      { name: 'note', type: 'text', label: '備註（選填）' },
      { name: 'place', type: 'text', label: '手動輸入的地點（選填）' },
      { name: 'organizationId', type: 'text', label: '共用機構編號（選填）' },
      { name: 'peopleIds', type: 'text', label: '共用人物編號，以逗號分隔' },
      { name: 'weekday', type: 'number', label: '星期（0 是星期日，6 是星期六）' },
      { name: 'time', type: 'text', label: '出現時間（24 小時，如 00:00）' },
      { name: 'effectiveAt', type: 'datetime', label: '此版本何時開始生效' },
      { name: 'stopped', type: 'bool', label: '此版本是否停用後續排程' },
      { name: 'tagIds', type: 'text', label: '共用標籤編號，以逗號分隔' },
      ...systemCols,
    ],
  },
  bujoCompletions: {
    file: 'bujo', description: '重複待辦各次完成紀錄；未完成依排程計算。',
    columns: [
      { name: 'scheduleId', type: 'text', label: '排程版本編號' },
      { name: 'occurrenceDate', type: 'date', label: '原訂出現日' },
      { name: 'completedDate', type: 'date', label: '實際完成日（空白代表取消完成）' },
      ...systemCols,
    ],
  },
  bujoCalendarCompletions: {
    file: 'bujo', description: '行事曆待辦的實際完成日和完成時的資料；行程刪除後仍可回查。',
    columns: [
      { name: 'entryKey', type: 'text', label: '連動待辦的固定識別鍵' },
      { name: 'completedDate', type: 'date', label: '實際完成日；空白代表取消完成' },
      { name: 'details', type: 'text', label: '供回查的行程摘要 JSON（APP 自動填）' },
      ...systemCols,
    ],
  },
  medItems: {
    file: 'meds', description: '中藥、西藥和保健品清單。同一種藥建一個品項。',
    columns: [
      { name: 'name', type: 'text', label: '品項名稱' },
      { name: 'kind', type: 'text', label: '中藥／西藥／保健品' },
      { name: 'unit', type: 'text', label: '單位，例如包、粒、顆' },
      { name: 'mode', type: 'text', label: '庫存方式：batch 分批／total 累加／none 只記服用' },
      { name: 'stockSince', type: 'datetime', label: '由只記服用切換成直接累加的時間（APP 填寫）' },
      { name: 'note', type: 'text', label: '備註' },
      ...systemCols,
    ],
  },
  medBatches: {
    file: 'meds', description: '分批管理品項的領藥或購買紀錄，每批可保留不同成分。',
    columns: [
      { name: 'itemId', type: 'text', label: 'medItems 的品項編號' },
      { name: 'receivedDate', type: 'date', label: '領藥／購買日期' },
      { name: 'expiryDate', type: 'date', label: '使用期限（選填）' },
      { name: 'ingredients', type: 'text', label: '成分明細（選填，可逐行輸入）' },
      ...systemCols,
    ],
  },
  medStock: {
    file: 'meds', description: '初始數量及每次補貨。庫存由這些數量減去應扣庫存的服用紀錄計算。',
    columns: [
      { name: 'itemId', type: 'text', label: 'medItems 的品項編號' },
      { name: 'batchId', type: 'text', label: 'medBatches 的批次編號（直接累加時留白）' },
      { name: 'quantity', type: 'number', label: '增加數量' },
      ...systemCols,
    ],
  },
  medLogs: {
    file: 'meds', description: '每種品項每次服用一列，實際時間和每日清單歸屬日分開。',
    columns: [
      { name: 'itemId', type: 'text', label: 'medItems 的品項編號' },
      { name: 'batchId', type: 'text', label: 'medBatches 的批次編號（依品項庫存方式填寫）' },
      { name: 'time', type: 'datetime', label: '實際服用時間' },
      { name: 'date', type: 'date', label: '歸屬日期（空白預設採實際日期）' },
      { name: 'quantity', type: 'number', label: '實際服用量' },
      { name: 'stockEffect', type: 'text', label: '庫存影響：batch 扣批次／total 扣品項／pending 待補批次／none 不扣' },
      { name: 'skipStock', type: 'bool', label: '補登時只補紀錄、不扣庫存' },
      ...systemCols,
    ],
  },
  medCombos: {
    file: 'meds', description: '手動套用的常用組合，綁定品項和常用劑量。',
    columns: [
      { name: 'name', type: 'text', label: '組合名稱' },
      { name: 'entries', type: 'text', label: '品項及劑量（APP 填寫，JSON）' },
      ...systemCols,
    ],
  },
  medCommands: {
    file: 'meds', description: '系統用的儲存操作編號，避免網路中斷後重送造成同一筆重複扣量。',
    columns: systemCols,
  },
  waterLogs: {
    file: 'water',
    description: '喝水紀錄。可以直接在最下方新增一列，只要填 time（時間，例 2026/11/17 14:30）和 ml，其他欄位 APP 會自動補上。',
    columns: [
      { name: 'time', type: 'datetime', label: '喝完的時間（必填）' },
      { name: 'ml', type: 'number', label: '喝了多少 ml（必填）' },
      { name: 'drink', type: 'text', label: '喝什麼（填飲品清單裡的名稱；空白 = 清單第一個，預設是開水）' },
      { name: 'note', type: 'text', label: '備註' },
      { name: 'date', type: 'date', label: '日期（APP 依 time 自動填）' },
      { name: 'createdVia', type: 'text', label: '在哪裡輸入（water = 喝水 APP、sheet = 直接在試算表）' },
      ...systemCols,
    ],
  },
  waterDays: {
    file: 'water',
    description: '每天的目標與是否達標（APP 自動維護）。過了當天就鎖定目標，之後體重改變不影響。',
    columns: [
      { name: 'date', type: 'date', label: '日期' },
      { name: 'goal', type: 'number', label: '當天目標 ml' },
      { name: 'total', type: 'number', label: '當天喝水總量 ml' },
      { name: 'achieved', type: 'bool', label: '是否達標' },
      { name: 'weightUsed', type: 'number', label: '計算目標用的體重 kg（空白 = 沒有體重，用預設目標）' },
      { name: 'factor', type: 'number', label: '計算用的係數 ml/kg' },
      { name: 'extraMl', type: 'number', label: '計算用的額外加量 ml' },
      { name: 'rounded', type: 'bool', label: '是否四捨五入到百位' },
      { name: 'locked', type: 'bool', label: '目標是否已鎖定（過了當天）' },
      ...systemCols,
    ],
  },
  waterCups: {
    file: 'water',
    description: '常用杯子，點一下就記一杯。',
    columns: [
      { name: 'name', type: 'text', label: '名稱（例：保溫瓶）' },
      { name: 'ml', type: 'number', label: '容量 ml' },
      { name: 'sort', type: 'number', label: '排序' },
      ...systemCols,
    ],
  },
  waterDrinks: {
    file: 'water',
    description: '飲品清單（記錄時選喝什麼）。第一個是預設飲品。目前所有飲品都算 100% 喝水量。請在 APP 裡修改。',
    columns: [
      { name: 'name', type: 'text', label: '名稱（例：開水、茶）' },
      { name: 'sort', type: 'number', label: '排序（最小的是預設飲品）' },
      ...systemCols,
    ],
  },
  waterSettings: {
    file: 'water',
    description: '喝水 APP 的設定，請在 APP 裡修改。',
    columns: [
      { name: 'key', type: 'text', label: '設定名稱' },
      { name: 'value', type: 'any', label: '設定值' },
    ],
  },
  healthBodyMeasurements: {
    file: 'health',
    formerNames: ['healthWeights'],
    description: '身體量測（體重計量的，一次量測一列）。可以直接在最下方新增一列，只要填 time 和 kg，其他欄位有量才填。',
    columns: [
      { name: 'time', type: 'datetime', label: '量的時間（必填）' },
      { name: 'timing', type: 'text', label: '量測時段：起床後、日間、睡前（空白時 APP 自動設為起床後）' },
      { name: 'kg', type: 'number', label: '體重 kg（必填）' },
      { name: 'note', type: 'text', label: '備註' },
      { name: 'date', type: 'date', label: '日期（APP 依 time 自動填）' },
      { name: 'createdVia', type: 'text', label: '在哪裡輸入（water、health、sheet）' },
      ...systemCols,
      { name: 'bodyFatPct', type: 'number', label: '體脂肪 %' },
      { name: 'bodyFatKg', type: 'number', label: '體脂肪 kg' },
      { name: 'visceralFatLevel', type: 'number', label: '內臟脂肪程度（等級，沒有單位）' },
      { name: 'bmiScale', type: 'number', label: '體重計顯示的 BMI（APP 另外用身高自動算，不寫進試算表）' },
      { name: 'bmiOk', type: 'bool', label: '體重計 BMI 和自動算的不同時，已確認不用改（TRUE）' },
      { name: 'bodyFatOk', type: 'bool', label: '體重 × 體脂肪 % 和體脂肪 kg 不同時，已確認不用改（TRUE）' },
      { name: 'skeletalMuscleOk', type: 'bool', label: '體重 × 骨骼肌 % 和骨骼肌 kg 不同時，已確認不用改（TRUE）' },
      { name: 'skeletalMusclePct', type: 'number', label: '骨骼肌 %' },
      { name: 'skeletalMuscleKg', type: 'number', label: '骨骼肌 kg' },
      { name: 'muscleKg', type: 'number', label: '肌肉量 kg' },
      { name: 'bodyAge', type: 'number', label: '身體年齡' },
      { name: 'bmrKcal', type: 'number', label: '基礎代謝 kcal' },
      { name: 'personId', type: 'text', label: '是誰的資料（空白 = 我自己）' },
      { name: 'labReportId', type: 'text', label: '來源健檢報告編號（選填）' },
    ],
  },
  healthOccasionalItems: {
    file: 'health',
    description: '偶爾量測的項目清單（身高、各部位圍度⋯⋯）。請在 APP 裡新增或修改。',
    columns: [
      { name: 'name', type: 'text', label: '項目名稱（例：腰圍）' },
      { name: 'unit', type: 'text', label: '單位（例：cm）' },
      { name: 'sort', type: 'number', label: '排序' },
      { name: 'code', type: 'text', label: 'APP 內建項目的代號（height = 身高，用來算 BMI；請勿修改）' },
      ...systemCols,
    ],
  },
  healthOccasionalMeasurements: {
    file: 'health',
    description: '偶爾量測的紀錄，一個項目一列。可以直接在最下方新增一列，填 time、item（項目清單裡的名稱）、value。',
    columns: [
      { name: 'time', type: 'datetime', label: '量的時間（必填）' },
      { name: 'item', type: 'text', label: '項目（填項目清單裡的名稱，必填）' },
      { name: 'value', type: 'number', label: '數值（必填）' },
      { name: 'note', type: 'text', label: '備註' },
      { name: 'date', type: 'date', label: '日期（APP 依 time 自動填）' },
      { name: 'createdVia', type: 'text', label: '在哪裡輸入（health、sheet）' },
      { name: 'personId', type: 'text', label: '是誰的資料（空白 = 我自己）' },
      ...systemCols,
      { name: 'labReportId', type: 'text', label: '來源健檢報告編號（選填）' },
    ],
  },
  healthBloodPressure: {
    file: 'health',
    description: '血壓紀錄，量一次一列。可以直接在最下方新增一列，填 time、systolic、diastolic。',
    columns: [
      { name: 'time', type: 'datetime', label: '量的時間（必填）' },
      { name: 'systolic', type: 'number', label: '收縮壓（高）mmHg（必填）' },
      { name: 'diastolic', type: 'number', label: '舒張壓（低）mmHg（必填）' },
      { name: 'pulse', type: 'number', label: '脈搏 次/分' },
      { name: 'note', type: 'text', label: '備註' },
      { name: 'date', type: 'date', label: '日期（APP 依 time 自動填）' },
      { name: 'createdVia', type: 'text', label: '在哪裡輸入（health、sheet）' },
      { name: 'personId', type: 'text', label: '是誰的資料（空白 = 我自己）' },
      ...systemCols,
      { name: 'labReportId', type: 'text', label: '來源健檢報告編號（選填）' },
    ],
  },
  healthBloodGlucose: {
    file: 'health',
    description: '血糖紀錄，量一次一列。可以直接在最下方新增一列，填 time、timing、mgdl。',
    columns: [
      { name: 'time', type: 'datetime', label: '量的時間（必填）' },
      { name: 'timing', type: 'text', label: '測量時機（空腹、飯前、飯後2小時、睡前、隨機，必填）' },
      { name: 'meal', type: 'text', label: '餐別（早餐、午餐、晚餐、其他；只有飯前／飯後2小時使用）' },
      { name: 'mgdl', type: 'number', label: '血糖 mg/dL（必填）' },
      { name: 'note', type: 'text', label: '備註' },
      { name: 'date', type: 'date', label: '日期（APP 依 time 自動填）' },
      { name: 'createdVia', type: 'text', label: '在哪裡輸入（health、sheet）' },
      { name: 'personId', type: 'text', label: '是誰的資料（空白 = 我自己）' },
      ...systemCols,
    ],
  },
  healthTemperature: {
    file: 'health',
    description: '體溫紀錄，量一次一列。可以直接在最下方新增一列，填 time、kind、site、celsius。',
    columns: [
      { name: 'time', type: 'datetime', label: '量的時間（必填）' },
      { name: 'kind', type: 'text', label: '種類（一般、基礎，必填）' },
      { name: 'site', type: 'text', label: '部位（耳溫、額溫、口溫、腋溫；空白 = 不知道）' },
      { name: 'celsius', type: 'number', label: '體溫 °C（必填）' },
      { name: 'note', type: 'text', label: '備註' },
      { name: 'date', type: 'date', label: '日期（APP 依 time 自動填）' },
      { name: 'createdVia', type: 'text', label: '在哪裡輸入（health、sheet）' },
      { name: 'personId', type: 'text', label: '是誰的資料（空白 = 我自己）' },
      ...systemCols,
    ],
  },
  healthLabReports: {
    file: 'health',
    description: '健檢 / 檢驗報告，一次檢驗一列；結果在 healthLabResults。建議在 APP 裡新增。',
    columns: [
      { name: 'date', type: 'date', label: '檢驗日期（必填）' },
      { name: 'kind', type: 'text', label: '種類（健檢、門診檢驗、其他）' },
      { name: 'place', type: 'text', label: '醫院 / 診所' },
      { name: 'note', type: 'text', label: '備註' },
      { name: 'createdVia', type: 'text', label: '在哪裡輸入（health、sheet）' },
      { name: 'personId', type: 'text', label: '是誰的資料（空白 = 我自己）' },
      ...systemCols,
    ],
  },
  healthLabItems: {
    file: 'health',
    description: '檢驗項目清單（單位、預設正常範圍）。請在 APP 裡新增或修改。',
    columns: [
      { name: 'name', type: 'text', label: '項目名稱（例：總膽固醇）' },
      { name: 'unit', type: 'text', label: '單位' },
      { name: 'type', type: 'text', label: '數字 或 文字（文字 = 選項，例：尿蛋白 −、±、+）' },
      { name: 'refLow', type: 'number', label: '預設正常範圍下限（報告沒印範圍時用）' },
      { name: 'refHigh', type: 'number', label: '預設正常範圍上限' },
      { name: 'redLow', type: 'number', label: '低於這個算明顯異常（紅色）' },
      { name: 'redHigh', type: 'number', label: '高於或等於這個算明顯異常（紅色）' },
      { name: 'options', type: 'text', label: '文字項目的選項（用逗號分開）' },
      { name: 'warnOptions', type: 'text', label: '算「注意」的選項（黃色）' },
      { name: 'badOptions', type: 'text', label: '算「異常」的選項（紅色）' },
      { name: 'sort', type: 'number', label: '排序' },
      { name: 'code', type: 'text', label: 'APP 內建項目的代號（hba1c = 糖化血色素，血糖頁會顯示；請勿修改）' },
      ...systemCols,
      { name: 'category', type: 'text', label: '檢驗分類（例：血糖、肝功能；可填「未分類」）' },
      { name: 'aliases', type: 'text', label: '檢驗別名（逗號分隔）' },
      { name: 'important', type: 'bool', label: '重點項目（TRUE）' },
    ],
  },
  healthLabResults: {
    file: 'health',
    description: '檢驗結果，一個項目一列；reportId 對到 healthLabReports 的 id。建議在 APP 裡新增。',
    columns: [
      { name: 'reportId', type: 'text', label: '哪一份報告（healthLabReports 的 id，必填）' },
      { name: 'item', type: 'text', label: '項目（填檢驗項目清單裡的名稱，必填）' },
      { name: 'value', type: 'number', label: '數值（數字項目）' },
      { name: 'text', type: 'text', label: '結果文字（文字項目，例：±）' },
      { name: 'refLow', type: 'number', label: '報告上印的正常範圍下限（沒印就空白）' },
      { name: 'refHigh', type: 'number', label: '報告上印的正常範圍上限' },
      { name: 'date', type: 'date', label: '檢驗日期（和報告不同天才填，空白 = 報告的日期）' },
      { name: 'note', type: 'text', label: '備註' },
      { name: 'createdVia', type: 'text', label: '在哪裡輸入（health、sheet）' },
      { name: 'personId', type: 'text', label: '是誰的資料（空白 = 我自己）' },
      ...systemCols,
      { name: 'qualifier', type: 'text', label: '數值比較符號（< 或 >）' },
      { name: 'interpretation', type: 'text', label: '報告判讀（正常、偏高、偏低、注意、異常）' },
    ],
  },
  healthSettings: {
    file: 'health',
    description: '健康 APP 的設定，請在 APP 裡修改。',
    columns: [
      { name: 'key', type: 'text', label: '設定名稱' },
      { name: 'value', type: 'any', label: '設定值' },
    ],
  },
  healthConditionItems: {
    file: 'health',
    description: '健康、廁所大事、生理期共用症狀清單。分類留空時畫面顯示「其他」。',
    columns: [
      { name: 'name', type: 'text', label: '症狀名稱（必填、不可重複）' },
      { name: 'showInHealth', type: 'bool', label: '是否顯示於健康 APP' },
      { name: 'showInPeriod', type: 'bool', label: '是否顯示於生理期 APP' },
      { name: 'showInBowel', type: 'bool', label: '是否顯示於廁所大事 APP' },
      { name: 'sort', type: 'number', label: '排序' },
      { name: 'archived', type: 'bool', label: '停用（TRUE；歷史紀錄仍保留）' },
      ...systemCols,
      { name: 'category', type: 'text', label: '症狀分類（選填）' },
      { name: 'note', type: 'text', label: '選擇症狀時的填寫參考（選填）' },
    ],
  },
  healthConditionLogs: {
    file: 'health',
    description: '共用身體狀況，一個症狀一列。直接補資料時填 date、symptom，其他可留白。',
    columns: [
      { name: 'time', type: 'datetime', label: '發生時間（選填）' },
      { name: 'date', type: 'date', label: '日期（必填）' },
      { name: 'symptom', type: 'text', label: '症狀名稱（必填，需存在 healthConditionItems）' },
      { name: 'severity', type: 'text', label: '程度（輕微、中等、嚴重；選填）' },
      { name: 'note', type: 'text', label: '備註' },
      { name: 'personId', type: 'text', label: '是誰的資料（第一版空白 = 我自己）' },
      { name: 'createdVia', type: 'text', label: '在哪裡輸入（period、health、bowel、sheet）' },
      ...systemCols,
      { name: 'groupId', type: 'text', label: '同次健康記錄編號（由 APP 填寫）' },
      { name: 'groupTime', type: 'datetime', label: '健康記錄的本次時間（選填）' },
      { name: 'bowelId', type: 'text', label: '關聯如廁紀錄編號（由 APP 填寫）' },
      { name: 'useBowelTime', type: 'bool', label: '隨如廁時間更新（TRUE）' },
    ],
  },
  periodCycles: {
    file: 'period',
    description: '一次經期一列。補已結束的舊資料只需填 startDate、endDate；一列代表一次經期。',
    columns: [
      { name: 'startDate', type: 'date', label: '開始日（必填，YYYY-MM-DD）' },
      { name: 'endDate', type: 'date', label: '最後一天（進行中的最新一次可留白）' },
      { name: 'excludeFromPrediction', type: 'bool', label: '不納入預測（TRUE；空白 = FALSE）' },
      { name: 'note', type: 'text', label: '整次經期備註' },
      ...systemCols,
    ],
  },
  periodDays: {
    file: 'period',
    description: '每日出血，有資料才存；正式經期外也可記錄，不會自動改變經期起訖。每個日期最多一列。',
    columns: [
      { name: 'date', type: 'date', label: '日期（必填，YYYY-MM-DD）' },
      { name: 'flow', type: 'text', label: '量（點狀、極少、少量、普通、偏多、大量）' },
      { name: 'colors', type: 'text', label: '血色（可複選：粉紅、鮮紅、暗紅、褐色、深褐／近黑、其他；用「、」分隔）' },
      { name: 'clotSize', type: 'text', label: '最大血塊（無、小於1 cm、1～2.4 cm、2.5 cm以上、未觀察）' },
      { name: 'note', type: 'text', label: '當日備註' },
      ...systemCols,
    ],
  },
  periodSettings: {
    file: 'period',
    description: '生理期 APP 的預測與提醒設定，請在 APP 裡修改。',
    columns: [
      { name: 'key', type: 'text', label: '設定名稱' },
      { name: 'value', type: 'any', label: '設定值' },
    ],
  },
  bowelLogs: {
    file: 'bowel',
    description:
      '如廁紀錄，一次一列。可以直接在最下方新增一列，只要填 time；有排出就填 types，沒填 types 代表沒排出。選項請照欄位說明填中文；可以選好幾個的用「、」分開（例：1、4）。',
    columns: [
      { name: 'time', type: 'datetime', label: '時間（必填）' },
      { name: 'passed', type: 'bool', label: 'APP 依 types 自動填：有選型態 = TRUE，沒選 = FALSE（請勿手動修改）' },
      { name: 'types', type: 'text', label: '型態（布里斯托 1–7、未觀察；可複選；空白 = 沒排出）' },
      { name: 'amount', type: 'text', label: '量（極少、少量、普通、普通偏多、大量）' },
      { name: 'color', type: 'text', label: '顏色（黃色、黃褐色、褐色、深褐色、綠色、黑色、紅色、灰白色、未觀察）' },
      { name: 'afterFeeling', type: 'text', label: '排便後感受（排乾淨、排不乾淨、仍有便意）' },
      { name: 'ease', type: 'text', label: '順暢度（順暢、稍微用力、非常用力）' },
      { name: 'urgency', type: 'text', label: '急迫程度（無、稍急、非常急、來不及）' },
      { name: 'duration', type: 'text', label: '花多久（5分鐘內、5～10分鐘、10～20分鐘、20分鐘以上）' },
      { name: 'smellLevel', type: 'text', label: '氣味強度（很淡、普通、較臭、非常臭、未觀察）' },
      { name: 'smellType', type: 'text', label: '特殊氣味（甜味、酸味、腐敗味、其他、無特殊氣味、未觀察）' },
      { name: 'symptoms', type: 'text', legacyRead: true, label: '舊排便觀察（供搬移）' },
      { name: 'note', type: 'text', label: '備註' },
      { name: 'date', type: 'date', label: '日期（APP 依 time 自動填）' },
      { name: 'createdVia', type: 'text', label: '在哪裡輸入（bowel = 廁所大事 APP、hub = 綜合首頁、sheet = 直接在試算表）' },
      ...systemCols,
      { name: 'noSpecialObservation', type: 'bool', label: '有觀察但沒有特殊狀況（TRUE；空白為未記錄）' },
    ],
  },
  hubTags: {
    file: 'hub',
    description: '行事曆與記帳的共用標籤。直接新增只需填 name。',
    columns: [
      { name: 'name', type: 'text', label: '標籤名稱（必填，不含 #，不可重複）' },
      { name: 'color', type: 'text', label: '顏色（選填）' },
      { name: 'order', type: 'number', label: '排序（選填）' },
      { name: 'archived', type: 'bool', label: '停用（TRUE = 選單不顯示，保留既有紀錄）' },
      ...systemCols,
    ],
  },
  hubPeople: {
    file: 'hub',
    description: '共用人物，供行事曆、分帳與借款使用。直接新增時只要填 name（暱稱）。請在 APP 裡改暱稱，讓用到的紀錄一起更新。',
    columns: [
      { name: 'name', type: 'text', label: '暱稱（必填，不可重複）' },
      { name: 'isSelf', type: 'bool', label: '是不是我自己（TRUE；全部只有一筆）' },
      { name: 'sort', type: 'number', label: '排序' },
      { name: 'archived', type: 'bool', label: '停用（TRUE = 選單不再出現，舊紀錄保留）' },
      { name: 'note', type: 'text', label: '備註' },
      ...systemCols,
      { name: 'fullName', type: 'text', label: '姓名（選填）' },
      { name: 'solarBirthday', type: 'text', label: '國曆生日（MM/DD 或 YYYY/MM/DD）' },
      { name: 'lunarBirthday', type: 'text', label: '農曆生日（MM/DD 或 YYYY/MM/DD）' },
      { name: 'solarMemorial', type: 'text', label: '國曆祭日（MM/DD 或 YYYY/MM/DD）' },
      { name: 'lunarMemorial', type: 'text', label: '農曆祭日（MM/DD 或 YYYY/MM/DD）' },
      { name: 'lunarBirthdayLeap', type: 'text', label: '農曆生日閏月（fallback = 無閏月時用普通月；only = 只在同閏月）' },
      { name: 'lunarMemorialLeap', type: 'text', label: '農曆祭日閏月（fallback = 無閏月時用普通月；only = 只在同閏月）' },
      { name: 'noLongerInContact', type: 'bool', label: '不再聯繫（TRUE = 行事曆不顯示人物紀念日）' },
      { name: 'metDate', type: 'text', label: '認識日期（選填；YYYY、YYYY/MM 或 YYYY/MM/DD，生日與祭日從這時起顯示）' },
    ],
  },
  hubPersonGroups: {
    file: 'hub', description: '人物群組清單，一列一個群組。',
    columns: [
      { name: 'name', type: 'text', label: '群組名稱' },
      { name: 'sort', type: 'number', label: '排序（選填）' },
      { name: 'archived', type: 'bool', label: '停用（既有資料仍顯示）' },
      ...systemCols,
    ],
  },
  hubPersonGroupMembers: {
    file: 'hub', description: '人物群組成員，一列代表某人加入一個群組。',
    columns: [
      { name: 'personId', type: 'text', label: '人物編號（hubPeople.id）' },
      { name: 'groupId', type: 'text', label: '群組編號（hubPersonGroups.id）' },
      ...systemCols,
    ],
  },
  hubPersonInfoItems: {
    file: 'hub', description: '共用人物資訊項目清單，一列一個項目。',
    columns: [
      { name: 'name', type: 'text', label: '項目名稱' },
      { name: 'sort', type: 'number', label: '排序（選填）' },
      { name: 'archived', type: 'bool', label: '停用（既有資料仍顯示）' },
      ...systemCols,
    ],
  },
  hubPersonInfoValues: {
    file: 'hub', description: '人物資訊，一列是某人填的一個項目。',
    columns: [
      { name: 'personId', type: 'text', label: '人物編號（hubPeople.id）' },
      { name: 'itemId', type: 'text', label: '項目編號（hubPersonInfoItems.id）' },
      { name: 'content', type: 'text', label: '資訊內容' },
      ...systemCols,
    ],
  },
  hubPersonRelationTypes: {
    file: 'hub', description: '共用人物關係稱呼，一列一個稱呼。',
    columns: [
      { name: 'name', type: 'text', label: '關係稱呼（如媽媽）' },
      { name: 'sort', type: 'number', label: '排序（選填）' },
      { name: 'archived', type: 'bool', label: '停用（既有資料仍顯示）' },
      ...systemCols,
    ],
  },
  hubPersonRelations: {
    file: 'hub', description: '每段關係只存一列。人物 A 是人物 B 的某個關係稱呼。',
    columns: [
      { name: 'personAId', type: 'text', label: '人物 A 編號（未連結可留空）' },
      { name: 'personAName', type: 'text', label: '人物 A 的名字（未連結時使用）' },
      { name: 'personBId', type: 'text', label: '人物 B 編號（未連結可留空）' },
      { name: 'personBName', type: 'text', label: '人物 B 的名字（未連結時使用）' },
      { name: 'typeId', type: 'text', label: '關係稱呼編號（hubPersonRelationTypes.id）' },
      ...systemCols,
    ],
  },
  hubOrganizations: {
    file: 'hub',
    description: '機構（銀行、證券商、電子支付、商店、醫院⋯⋯）。記帳的帳戶掛在機構底下。可以直接新增一列，只要填 name。',
    columns: [
      { name: 'name', type: 'text', label: '名稱（必填，不可重複；例：永豐銀行）' },
      { name: 'kind', type: 'text', label: '類別（商店、餐飲、銀行、證券、保險、電子支付、醫療、公司、政府、交通、藝文場館、運動場館、教育機構、宗教團體、旅遊服務、售票平台、數位服務、美容美髮、地點、其他）' },
      { name: 'foreign', type: 'bool', label: '國外的店家 / 機構（TRUE；刷卡時自動勾國外交易手續費）' },
      { name: 'sort', type: 'number', label: '排序' },
      { name: 'archived', type: 'bool', label: '停用（TRUE）' },
      { name: 'note', type: 'text', label: '備註' },
      ...systemCols,
      { name: 'address', type: 'text', label: '地址（選填）' },
      { name: 'phone', type: 'text', label: '電話（選填）' },
      { name: 'website', type: 'text', label: '網站（選填）' },
      { name: 'renameTo', type: 'text', label: '尚未完成同步的改名（APP 管理）' },
      { name: 'settlementAccountId', type: 'text', label: '券商預設交割帳戶編號（moneyAccounts.id；在投資 APP 設定）' },
      { name: 'feeRebateRate', type: 'number', label: '券商預設手續費折讓比例（%，例：72；在投資 APP 設定）' },
    ],
  },
  calendarGroups: {
    file: 'calendar',
    description: '行事曆群組。第一次使用會建立「一般」；已有行程的群組只停用，不永久刪除。',
    columns: [
      { name: 'name', type: 'text', label: '群組名稱（必填）' },
      { name: 'color', type: 'text', label: '顏色（CSS 色碼，例 #1f6fd1）' },
      { name: 'kind', type: 'text', label: 'user = 自訂群組；system = 其他 APP 的系統群組' },
      { name: 'sourceType', type: 'text', label: '系統群組來源；自訂群組空白' },
      { name: 'sort', type: 'number', label: '排序' },
      { name: 'hidden', type: 'bool', label: '暫時隱藏（TRUE）' },
      { name: 'archived', type: 'bool', label: '停用（TRUE；舊行程保留）' },
      ...systemCols,
    ],
  },
  calendarEvents: {
    file: 'calendar',
    description: '行程；待辦不放這裡。title 可空白，APP 畫面會顯示「未命名行程」並提醒補上。日期請填 YYYY-MM-DD，時間請填 HH:mm。',
    columns: [
      { name: 'title', type: 'text', label: '標題（可先空白；APP 顯示「未命名行程」並提醒補上）' },
      { name: 'groupId', type: 'text', label: '主要群組 id（APP 自動帶入預設群組）' },
      { name: 'parentEventId', type: 'text', label: '所屬主行程 id；一般行程 / 主行程空白' },
      { name: 'timeType', type: 'text', label: 'range（時段）/ point（時間點）/ allDay（全天）' },
      { name: 'startDate', type: 'date', label: '開始日期（必填）' },
      { name: 'startTime', type: 'text', label: '開始時間 HH:mm；全天空白' },
      { name: 'startTimeZone', type: 'text', label: '開始時區（IANA，例 Asia/Taipei）' },
      { name: 'startUtcOffset', type: 'text', label: '開始時間儲存時的 UTC 位移（例 +08:00；用來保留過去實際時刻）' },
      { name: 'startDisambiguation', type: 'text', label: '日光節約重複時刻：earlier（第一次）/ later（第二次）' },
      { name: 'endDate', type: 'date', label: '結束日期；全天包含這一天' },
      { name: 'endTime', type: 'text', label: '結束時間 HH:mm；時間點 / 全天空白' },
      { name: 'endTimeZone', type: 'text', label: '結束時區（IANA）' },
      { name: 'endUtcOffset', type: 'text', label: '結束時間儲存時的 UTC 位移' },
      { name: 'endDisambiguation', type: 'text', label: '結束時間為重複時刻時選第一次 / 第二次' },
      { name: 'timeMode', type: 'text', label: 'fixedZone（固定時區）/ floatingLocal（跟著所在地）' },
      { name: 'timeZoneInferred', type: 'bool', label: '舊資料缺少時區、由主要時區推定（TRUE）' },
      { name: 'peopleIds', type: 'text', label: '共用人物 id（多個用逗號）' },
      { name: 'tagIds', type: 'text', label: '共用標籤 id（多個用逗號）' },
      { name: 'locationType', type: 'text', label: 'place（地點）/ route（起訖）/ online（線上）' },
      { name: 'startPlace', type: 'text', label: '地點或起點' },
      { name: 'endPlace', type: 'text', label: '終點（交通行程）' },
      { name: 'url', type: 'text', label: '線上會議或相關網址' },
      { name: 'note', type: 'text', label: '備註' },
      { name: 'status', type: 'text', label: 'scheduled（正常）/ cancelled（已取消）' },
      { name: 'recurrence', type: 'text', label: '重複規則' },
      { name: 'recurrenceParentId', type: 'text', label: '重複行程原規則 id' },
      { name: 'recurrenceInstanceKey', type: 'text', label: '重複行程原發生日期 / 實例鍵' },
      { name: 'exceptions', type: 'text', label: '重複行程略過的發生日期' },
      { name: 'bujoEnabled', type: 'bool', label: '同時加入子彈筆記（TRUE）' },
      { name: 'bujoSeriesId', type: 'text', label: '分段前的連動系列編號（APP 自動填）' },
      { name: 'bujoDateShift', type: 'number', label: '連動系列與原識別日期的差（APP 自動填）' },
      { name: 'bujoBoundary', type: 'date', label: '排程分段或截斷的原界線（APP 自動填）' },
      { name: 'reminders', type: 'text', label: '行程提醒設定 JSON' },
      { name: 'createdVia', type: 'text', label: '在哪裡輸入（calendar、sheet）' },
      ...systemCols,
      { name: 'elapsedEnabled', type: 'bool', label: '顯示經過時間（TRUE）' },
      { name: 'elapsedStopDate', type: 'date', label: '停止累積日期（選填）' },
      { name: 'countdownEnabled', type: 'bool', label: '顯示倒數日（TRUE）' },
      { name: 'ticketEnabled', type: 'bool', label: '顯示票券資訊（TRUE）' },
      { name: 'ticketPrice', type: 'number', label: '自己的票價（選填）' },
      { name: 'ticketCurrency', type: 'text', label: '票價幣別（選填）' },
      { name: 'ticketSeat', type: 'text', label: '自己的座位（選填）' },
    ],
  },
  calendarSettings: {
    file: 'calendar',
    description: '行事曆 APP 的設定，請在 APP 裡修改。',
    columns: [
      { name: 'key', type: 'text', label: '設定名稱' },
      { name: 'value', type: 'any', label: '設定值' },
    ],
  },
  moneyAccounts: {
    file: 'money',
    description: '帳戶（錢放在哪裡）。一個帳戶一種幣別。建議在 APP 裡新增；改名請在 APP 裡改（用到的紀錄會一起改）。',
    columns: [
      { name: 'name', type: 'text', label: '帳戶名稱（必填，不可重複；例：大戶 台幣活存）' },
      { name: 'type', type: 'text', label: '類型（現金、銀行、定存、信用卡、電子支付、儲值卡、禮券、回饋點數，必填）' },
      { name: 'currency', type: 'text', label: '幣別（TWD、USD、JPY⋯⋯；空白 = TWD）' },
      { name: 'org', type: 'text', label: '屬於哪個機構（填機構名稱，例：永豐銀行；現金可空白）' },
      { name: 'last4', type: 'text', label: '卡號 / 帳號後幾碼（選填，例：5009）' },
      { name: 'openingDate', type: 'date', label: '期初餘額是哪一天的（那天結束時的餘額；空白 = 不顯示餘額）' },
      { name: 'openingBalance', type: 'number', label: '那天的餘額（信用卡填那天的未繳金額，正數 = 欠款）' },
      { name: 'closingDay', type: 'number', label: '信用卡結帳日（1–31）' },
      { name: 'dueDay', type: 'number', label: '信用卡繳款日（1–31）' },
      { name: 'fxFeeRate', type: 'number', label: '信用卡國外交易手續費率 %（例 1.5；空白 = 1.5）' },
      { name: 'expiryDate', type: 'date', label: '禮券 / 儲值卡到期日（選填）' },
      { name: 'monthlyCheck', type: 'bool', label: '每月要不要盤點（空白 = 要；FALSE = 不用）' },
      { name: 'archived', type: 'bool', label: '停用（TRUE = 記帳時不出現，舊紀錄保留）' },
      { name: 'sort', type: 'number', label: '排序' },
      { name: 'note', type: 'text', label: '備註' },
      ...systemCols,
      { name: 'monthlyReconcile', type: 'bool', label: '列入每月對帳清單（TRUE = 列入；空白 = 未勾選）' },
      { name: 'autoPayAccount', type: 'text', label: '信用卡自動扣款的銀行帳戶名稱（選填；空白 = 不檢查餘額）' },
    ],
  },
  moneyCategories: {
    file: 'money',
    description: '分類。最多三層，用「 / 」分開（例：食 / 三餐 / 早餐）。可以直接新增一列，填 path、kind。',
    columns: [
      { name: 'path', type: 'text', label: '分類（必填；例：食 / 三餐 / 早餐，可只有一、兩層）' },
      { name: 'kind', type: 'text', label: '支出 或 收入（必填）' },
      { name: 'isInvest', type: 'bool', label: '投資類（TRUE = 不算進實際收支）' },
      { name: 'defaultBudget', type: 'text', label: '預設扣哪個預算（預算名稱；預算功能之後做）' },
      { name: 'systemKey', type: 'text', label: '系統分類代碼（投資連動用；請勿修改）' },
      { name: 'archived', type: 'bool', label: '停用（TRUE）' },
      { name: 'sort', type: 'number', label: '排序' },
      ...systemCols,
    ],
  },
  moneyTransactions: {
    file: 'money',
    description:
      '交易：一次付款、收款或轉帳（和帳單比對的單位）。分類、分帳等在明細 moneyLines（transaction 欄填這裡的 id）。金額一律正數，出 / 入看 direction。建議在 APP 裡新增。',
    columns: [
      { name: 'time', type: 'datetime', label: '消費 / 發生時間（選填；不知時間時只填 date）' },
      { name: 'direction', type: 'text', label: '出（錢從帳戶出去）、入（錢進帳戶）、轉帳；沒帳戶（朋友先幫我付、不用還了）時空白' },
      { name: 'account', type: 'text', label: '帳戶名稱（轉帳時是轉出的帳戶）' },
      { name: 'amount', type: 'number', label: '金額（帳戶幣別；一般支出／收入可填 0，轉帳／借還款須大於 0）' },
      { name: 'paidBy', type: 'text', label: '朋友先幫我付時，填人物名稱' },
      { name: 'currency', type: 'text', label: '幣別：只有沒帳戶時才填（有帳戶時看帳戶的幣別）；空白 = TWD' },
      { name: 'toAccount', type: 'text', label: '轉帳：轉入的帳戶' },
      { name: 'toAmount', type: 'number', label: '轉帳：轉入帳戶收到多少（換錢時填外幣金額；空白 = 和金額相同）' },
      { name: 'store', type: 'text', label: '店家 / 對象（填機構名稱；不在機構清單裡的會自動加進去）' },
      { name: 'branch', type: 'text', label: '分店（選填）' },
      { name: 'statementText', type: 'text', label: '帳單名稱（帳單上印的文字，對帳用）' },
      { name: 'note', type: 'text', label: '備註' },
      { name: 'category', type: 'text', label: '快速輸入：在試算表直接記帳時填分類（例：樂 / 數位內容），APP 打開時自動建立明細，這格會清空' },
      { name: 'budget', type: 'text', label: '快速輸入：預算（和 category 一起用）' },
      { name: 'date', type: 'date', label: '記帳日期（有 time 時 APP 自動填，沒有 time 時必填）' },
      { name: 'createdVia', type: 'text', label: '在哪裡輸入（money = 記帳 APP、sheet = 直接在試算表）' },
      ...systemCols,
      { name: 'postedDate', type: 'date', label: '入帳日（對帳時 APP 自動填）' },
      { name: 'statement', type: 'text', label: '繳卡費的轉帳：繳哪一期帳單（moneyStatements 的 id；APP 自動填）' },
      { name: 'tagIds', type: 'text', label: '共用標籤 id（多個用逗號）' },
      { name: 'origCurrency', type: 'text', label: '外幣交易的原始幣別（例 JPY；amount 與消費明細以原幣輸入）' },
      { name: 'twdAmount', type: 'number', label: '外幣交易換算的新台幣金額（正數，未換算時留空）' },
      { name: 'twdStatus', type: 'text', label: '台幣金額狀態（pending、estimated、final）' },
      { name: 'rewardFor', type: 'text', label: '回饋收入所對應的原消費交易 id' },
      { name: 'paymentCount', type: 'number', label: '分開付款的明細筆數（APP 自動填）' },
      { name: 'investmentId', type: 'text', label: '對應的投資交易 ID（APP 管理）' },
      { name: 'investmentGenerated', type: 'bool', label: '由投資連動產生（APP 管理）' },
      { name: 'investmentDeferred', type: 'bool', label: '配息發放日前不計帳戶餘額（APP 管理）' },
      { name: 'feeFor', type: 'text', label: '國外交易手續費所對應的原消費交易 id（APP 自動填）' },
      { name: 'agreedRate', type: 'number', label: '外幣代付約定匯率：1 單位原幣值多少台幣（選填）' },
      { name: 'settles', type: 'text', label: '還款與欠款的結清明細、當次匯率及約定匯率（APP 自動填）' },
      { name: 'manualFxRate', type: 'number', label: '外幣收支手動輸入的匯率（選填；不影響實際台幣金額）' },
      { name: 'expiryPending', type: 'text', label: '效期追蹤待同步命令（APP 維護，勿手動修改）' },
      { name: 'recurringPeriodId', type: 'text', label: '固定收支期別編號（APP 維護）' },
      { name: 'calendarEventId', type: 'text', label: '關聯的行事曆行程編號（APP 維護）' },
      { name: 'vouchers', type: 'text', label: '取得票券及使用／退回的分配（APP 維護）' },
      { name: 'voucherGenerated', type: 'text', label: '票券找零或損失的來源編號（APP 維護）' },
      { name: 'installmentGroupId', type: 'text', label: '分期群組編號（APP 維護）' },
      { name: 'installmentIndex', type: 'number', label: '分期第幾期（APP 維護）' },
      { name: 'installmentCount', type: 'number', label: '分期總期數（APP 維護）' },
      { name: 'installmentOriginalAmount', type: 'number', label: '分期原始總額（APP 維護）' },
      { name: 'installmentCurrency', type: 'text', label: '分期原始總額幣別（APP 維護）' },
    ],
  },
  moneyRecurring: {
    file: 'money', description: '固定收支的設定歷史；修改新增版本，保留過往期別。',
    columns: [
      { name: 'seriesId', type: 'text', label: '固定收支系列編號' },
      { name: 'effectiveDate', type: 'date', label: '設定生效日' },
      { name: 'name', type: 'text', label: '名稱' },
      { name: 'kind', type: 'text', label: '支出或收入' },
      { name: 'amount', type: 'number', label: '固定或預估金額' },
      { name: 'estimated', type: 'bool', label: '是否為預估金額' },
      { name: 'accountId', type: 'text', label: '帳戶編號（選填）' },
      { name: 'categoryId', type: 'text', label: '分類編號（選填）' },
      { name: 'budgetId', type: 'text', label: '預算編號（選填）' },
      { name: 'storeId', type: 'text', label: '店家／機構編號（選填）' },
      { name: 'cycle', type: 'text', label: '週期' },
      { name: 'everyDays', type: 'number', label: '自訂週期天數' },
      { name: 'startDate', type: 'date', label: '原訂首期日期' },
      { name: 'endDate', type: 'date', label: '結束日期（選填）' },
      { name: 'note', type: 'text', label: '備註' },
      { name: 'archived', type: 'bool', label: '停用' },
      ...systemCols,
      { name: 'reminderEnabled', type: 'bool', label: '是否提醒（空白預設是）' },
      { name: 'reminderDays', type: 'number', label: '提前提醒天數（空白沿用記帳設定）' },
    ],
  },
  moneyRecurringPeriods: {
    file: 'money', description: '已處理或曾處理的固定收支期別；實際記帳使用 moneyTransactions.recurringPeriodId 連結。',
    columns: [
      { name: 'seriesId', type: 'text', label: '固定收支系列編號' },
      { name: 'ruleId', type: 'text', label: '原設定版本編號' },
      { name: 'dueDate', type: 'date', label: '原訂到期日' },
      { name: 'skipped', type: 'bool', label: '跳過本期' },
      ...systemCols,
    ],
  },
  moneyLines: {
    file: 'money',
    description:
      '明細：交易底下的一筆（支出、收入、他欠我、我欠他、他還我、我還他、調整）。金額一律正數。統計、預算看這裡。建議在 APP 裡新增。',
    columns: [
      { name: 'transaction', type: 'text', label: '屬於哪筆交易（moneyTransactions 的 id，必填）' },
      { name: 'kind', type: 'text', label: '支出、收入、他欠我、我欠他、他還我、我還他、調整（必填）' },
      { name: 'amount', type: 'number', label: '金額（支出／收入可填 0；人物、借還款須大於 0；必填）' },
      { name: 'category', type: 'text', label: '分類（支出、收入必填；填分類的 path）' },
      { name: 'person', type: 'text', label: '人物名稱（他欠我、我欠他、他還我、我還他必填）' },
      { name: 'budget', type: 'text', label: '扣 / 放進哪個預算（預算功能之後做）' },
      { name: 'note', type: 'text', label: '備註' },
      { name: 'sort', type: 'number', label: '同一筆交易內的順序' },
      ...systemCols,
      { name: 'expiryTracked', type: 'bool', label: '是否加入效期追蹤（APP 維護）' },
      { name: 'expiryGroupId', type: 'text', label: '效期群組編號（APP 維護）' },
      { name: 'expiryPrimary', type: 'bool', label: '是否為主要記帳明細' },
      { name: 'expiryCount', type: 'number', label: '效期份數（主要明細）' },
      { name: 'expiryDefaultDate', type: 'date', label: '新增批次的預設效期' },
      { name: 'expiryDefaultPrecision', type: 'text', label: '預設效期精度（day 或 month）' },
      { name: 'expiryInstallment', type: 'bool', label: '是否屬於分期效期群組' },
      { name: 'usageItemId', type: 'text', label: '使用追蹤的物品編號（APP 維護）' },
    ],
  },
  moneyPayments: {
    file: 'money',
    description: '一般交易的付款明細：各帳戶實際分攤的付款或收款金額，使用帳戶幣別。',
    columns: [
      { name: 'transaction', type: 'text', label: '原交易 id（必填）' },
      { name: 'account', type: 'text', label: '付款或收款帳戶（必填）' },
      { name: 'amount', type: 'number', label: '該帳戶的金額（必填）' },
      { name: 'sort', type: 'number', label: '順序' },
      ...systemCols,
    ],
  },
  moneyCardPayments: {
    file: 'money',
    description:
      '信用卡繳款分配：一筆銀行扣款可以分配到同一發卡機構的多張卡、不同期帳單；同一期也可以分次繳。建議在 APP 裡操作。',
    columns: [
      { name: 'transaction', type: 'text', label: '銀行扣款交易（moneyTransactions 的 id，必填）' },
      { name: 'account', type: 'text', label: '繳入的信用卡帳戶（必填）' },
      { name: 'statement', type: 'text', label: '繳哪一期帳單（moneyStatements 的 id，必填）' },
      { name: 'amount', type: 'number', label: '這張卡／這一期分配到的金額（必填）' },
      { name: 'sort', type: 'number', label: '同一筆扣款內的順序' },
      ...systemCols,
    ],
  },
  moneyBudgets: {
    file: 'money',
    description: '預算（信封袋）。每個預算有理想金額、基本金額；每月草稿帶入基本金額。請在 APP 裡新增或修改（改名時用到的紀錄會一起改）。',
    columns: [
      { name: 'name', type: 'text', label: '預算名稱（必填，不可重複；例：日常雜支）' },
      { name: 'ideal', type: 'number', label: '理想金額（每月預計要放的；加總可以超過薪資，靠年終 / 獎金補）' },
      { name: 'basic', type: 'number', label: '基本金額（依每月花費；加總不超過薪資）' },
      { name: 'monthly', type: 'bool', label: '每月預算（空白 = 是；FALSE = 不是每月都放，例：年度保險費）' },
      { name: 'goal', type: 'number', label: '長期累積的目標金額（選填，顯示進度）' },
      { name: 'archived', type: 'bool', label: '停用（TRUE）' },
      { name: 'sort', type: 'number', label: '排序' },
      { name: 'note', type: 'text', label: '備註' },
      ...systemCols,
    ],
  },
  moneyBudgetAllocations: {
    file: 'money',
    description:
      '預算分配：某月放進某預算的錢（每月、追加、年終），以及「重新整理預算」的期初金額（期初）。預算可用 = 最新一次期初 ＋ 之後的分配 ＋ 放進預算的收入 − 扣預算的支出。建議在 APP 裡操作。',
    columns: [
      { name: 'month', type: 'text', label: '月份（YYYY-MM，必填）' },
      { name: 'budget', type: 'text', label: '預算名稱（必填）' },
      { name: 'kind', type: 'text', label: '每月、追加、年終、期初（必填）' },
      { name: 'amount', type: 'number', label: '金額（必填；可以是負數，例：期初是負的）' },
      { name: 'date', type: 'date', label: '期初才填：從哪一天開始算（那天開始時的金額）' },
      { name: 'ideal', type: 'number', label: '每月才填：當時的理想金額（算「今年還差多少到理想」用）' },
      { name: 'note', type: 'text', label: '備註' },
      ...systemCols,
    ],
  },
  moneyDeposits: {
    file: 'money',
    description: '定存單：定存帳戶裡的一張定存（本金、利率、到期日）。定存帳戶的餘額還是看交易（開定存 = 活存轉到定存）。建議在 APP 裡操作。',
    columns: [
      { name: 'account', type: 'text', label: '定存帳戶名稱（必填）' },
      { name: 'principal', type: 'number', label: '本金（必填）' },
      { name: 'rate', type: 'number', label: '年利率 %（選填）' },
      { name: 'startDate', type: 'date', label: '起存日（必填）' },
      { name: 'maturityDate', type: 'date', label: '到期日（必填；續存時改成新的到期日）' },
      { name: 'termMonths', type: 'number', label: '期間幾個月（續存時預設用這個）' },
      { name: 'fromAccount', type: 'text', label: '從哪個帳戶轉來（解約時預設轉回這裡）' },
      { name: 'endedDate', type: 'date', label: '解約 / 結束日（有值 = 已結束）' },
      { name: 'note', type: 'text', label: '備註' },
      ...systemCols,
    ],
  },
  moneyStatements: {
    file: 'money',
    description: '帳單：某個帳戶的一期（帳戶＋結帳日）。對帳在 APP 裡做；貼帳單明細時 APP 自動建立這一列。',
    columns: [
      { name: 'account', type: 'text', label: '帳戶名稱（必填）' },
      { name: 'closeDate', type: 'date', label: '結帳日（這一期的最後一天，必填）' },
      { name: 'dueDate', type: 'date', label: '繳款期限（信用卡；APP 依繳款日自動算）' },
      { name: 'amountDue', type: 'number', label: '應繳金額（信用卡）' },
      { name: 'doneAt', type: 'datetime', label: '對帳完成時間（APP 自動填）' },
      { name: 'note', type: 'text', label: '備註' },
      ...systemCols,
    ],
  },
  moneyStatementItems: {
    file: 'money',
    description:
      '帳單明細：帳單上的一行。可以在 APP 直接貼，也可以貼在這裡（填 account、closeDate、date、description、amount；信用卡刷卡是正數、退款是負數；銀行存入是正數、支出是負數）。',
    columns: [
      { name: 'account', type: 'text', label: '帳戶名稱（必填）' },
      { name: 'closeDate', type: 'date', label: '哪一期（結帳日，必填）' },
      { name: 'date', type: 'date', label: '消費日 / 交易日' },
      { name: 'postedDate', type: 'date', label: '入帳日' },
      { name: 'description', type: 'text', label: '帳單上的說明' },
      { name: 'amount', type: 'number', label: '金額（照帳單：信用卡刷卡正、退款負；銀行存入正、支出負，必填）' },
      { name: 'origCurrency', type: 'text', label: '外幣幣別（選填）' },
      { name: 'origAmount', type: 'number', label: '外幣金額（選填）' },
      { name: 'matched', type: 'text', label: '配對到的交易 id（APP 自動填，多筆用逗號；「不配對」= 手動取消配對）' },
      ...systemCols,
      { name: 'fxHistory', type: 'text', label: '外幣對帳實際台幣金額的更新與恢復資訊（APP 維護）' },
      { name: 'fxKept', type: 'text', label: '外幣對帳選擇保留原實際金額的確認紀錄（APP 維護）' },
    ],
  },
  moneyBalanceChecks: {
    file: 'money',
    description: '盤點：某個帳戶某一天的實際餘額（信用卡填未繳金額）。請在 APP 裡盤點。',
    columns: [
      { name: 'account', type: 'text', label: '帳戶名稱（必填）' },
      { name: 'date', type: 'date', label: '盤點哪一天的餘額（那天結束時，必填）' },
      { name: 'actual', type: 'number', label: '實際餘額（信用卡填未繳金額，正數 = 欠款；必填）' },
      { name: 'bookSnapshot', type: 'number', label: '盤點當下 APP 算的餘額（之後補登不改，看「原本差多少」用）' },
      { name: 'note', type: 'text', label: '備註' },
      ...systemCols,
    ],
  },
  moneySettings: {
    file: 'money',
    description: '記帳 APP 的設定，請在 APP 裡修改。',
    columns: [
      { name: 'key', type: 'text', label: '設定名稱' },
      { name: 'value', type: 'any', label: '設定值' },
    ],
  },
  hubSettings: {
    file: 'hub',
    description: '綜合 APP（首頁）的設定，請在 APP 裡修改。',
    columns: [
      { name: 'key', type: 'text', label: '設定名稱' },
      { name: 'value', type: 'any', label: '設定值' },
    ],
  },
  bowelSettings: {
    file: 'bowel',
    description: '「廁所大事」APP 的設定，請在 APP 裡修改。',
    columns: [
      { name: 'key', type: 'text', label: '設定名稱' },
      { name: 'value', type: 'any', label: '設定值' },
    ],
  },
} satisfies Record<string, TableDef>;

export type TableName = keyof typeof TABLES;

export const TABLE_NAMES = Object.keys(TABLES) as TableName[];

export function tablesOfFile(file: FileKey): TableName[] {
  return TABLE_NAMES.filter((t) => TABLES[t].file === file);
}

export function columnType(table: TableName, col: string): ColType | undefined {
  return (TABLES[table].columns as ColumnDef[]).find((c) => c.name === col)?.type;
}
