
const API = "https://fapi.binance.com/fapi/v1";

const SETTINGS = {
  M5:  { interval: "5m",  limit: 289, title: "M5 — 5 минут" },
  M15: { interval: "15m", limit: 97,  title: "M15 — 15 минут" },
  H1:  { interval: "1h",  limit: 25,  title: "H1 — 1 час" },
  H4:  { interval: "4h",  limit: 7,   title: "H4 — 4 часа" },
  D1:  { interval: "1d",  limit: 8,   title: "D1 — 1 день" }
};

const MIN_CHANGE = 5;
const REFRESH_MS = 60000;

const params = new URLSearchParams(location.search);
const timeframe = (params.get("tf") || "D1").toUpperCase();
const config = SETTINGS[timeframe] || SETTINGS.D1;

const tableHead = document.getElementById("tableHead");
const tableBody = document.getElementById("tableBody");
const pageTitle = document.getElementById("pageTitle");
const coinCount = document.getElementById("coinCount");
const updateInfo = document.getElementById("updateInfo");
const searchInput = document.getElementById("searchInput");

let currentRows = [];
let allRows = [];
let refreshTimer = null;

pageTitle.textContent = config.title;

document.querySelectorAll(".navigation a").forEach(link => {
  const linkTF = new URL(link.href).searchParams.get("tf");
  if (linkTF === timeframe) link.classList.add("active");
});

function formatPrice(value) {
  return Number(value).toLocaleString("en-US", {
    maximumFractionDigits: 8
  });
}

function formatPercent(value) {
  const number = Number(value);
  return `${number > 0 ? "+" : ""}${number.toFixed(2)}%`;
}

// Binance timestamps are displayed in UTC.
function formatTime(timestamp) {
  return new Intl.DateTimeFormat("ru-RU", {
    timeZone: "UTC",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  }).format(new Date(timestamp));
}

function percentColor(value) {
  const n = Number(value);
  const a = Math.abs(n);

  if (a < 5) return "#334155";

  if (n > 0) {
    if (a < 10) return "#67E8F9";
    if (a < 15) return "#0EA5E9";
    if (a < 50) return "#2563EB";
    return "#172554";
  }

  if (a < 10) return "#FDA4AF";
  if (a < 15) return "#F472B6";
  if (a < 50) return "#BE185D";
  return "#500724";
}

function percentTextColor(value) {
  const a = Math.abs(Number(value));

  if (a >= 15) return "#FFFFFF";
  if (Number(value) > 0 && a < 10) return "#082F49";
  if (Number(value) < 0 && a < 10) return "#500724";

  return "#FFFFFF";
}

async function getJSON(url) {
  const response = await fetch(url);

  if (!response.ok) {
    throw new Error(`Binance API: HTTP ${response.status}`);
  }

  return response.json();
}

async function getMarket() {
  const [exchange, tickers] = await Promise.all([
    getJSON(`${API}/exchangeInfo`),
    getJSON(`${API}/ticker/24hr`)
  ]);

  const activeSymbols = new Set(
    exchange.symbols
      .filter(s =>
        s.status === "TRADING" &&
        s.quoteAsset === "USDT" &&
        s.contractType === "PERPETUAL"
      )
      .map(s => s.symbol)
  );

  return tickers
    .filter(t =>
      activeSymbols.has(t.symbol) &&
      Math.abs(Number(t.priceChangePercent)) >= MIN_CHANGE
    )
    .sort((a, b) =>
      Math.abs(Number(b.priceChangePercent)) -
      Math.abs(Number(a.priceChangePercent))
    );
}

// Limit simultaneous requests to protect API rate limits.
async function runLimited(items, limit, task) {
  const results = new Array(items.length);
  let next = 0;

  async function worker() {
    while (true) {
      const index = next++;
      if (index >= items.length) return;

      try {
        results[index] = await task(items[index]);
      } catch (error) {
        console.warn("Data error:", items[index].symbol, error);
        results[index] = null;
      }
    }
  }

  await Promise.all(
    Array.from(
      { length: Math.min(limit, items.length) },
      () => worker()
    )
  );

  return results;
}

async function getHistory(ticker) {
  const url =
    `${API}/klines?symbol=${ticker.symbol}` +
    `&interval=${config.interval}&limit=${config.limit}`;

  const candles = await getJSON(url);

  if (!Array.isArray(candles) || candles.length < 2) {
    return null;
  }

  const points = candles.map((candle, index) => {
    const price = Number(candle[4]);
    const previousPrice = index > 0
      ? Number(candles[index - 1][4])
      : null;

    const change = previousPrice
      ? ((price - previousPrice) / previousPrice) * 100
      : null;

    return {
      time: Number(candle[6]) + 1,
      price,
      change
    };
  });

  const latest = points[points.length - 1];

  // On intraday pages, only show coins whose latest
  // timeframe movement has reached at least 5%.
  if (
    timeframe !== "D1" &&
    (latest.change === null ||
     Math.abs(latest.change) < MIN_CHANGE)
  ) {
    return null;
  }

  return {
    symbol: ticker.symbol,
    dailyChange: Number(ticker.priceChangePercent),
    points
  };
}

function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, char => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[char]);
}

function renderTable(rows, saveRows = true) {
  if (saveRows) allRows = rows;
  currentRows = rows;

  if (!rows.length) {
    tableHead.innerHTML = `
      <tr><th>Монета</th><th>Статус</th></tr>
    `;
    tableBody.innerHTML = `
      <tr><td colspan="2">
        Нет монет, соответствующих фильтрам ±5%.
      </td></tr>
    `;
    coinCount.textContent = "Найдено: 0";
    return;
  }

  const pointCount = Math.max(
    ...rows.map(row => row.points.length)
  );

  let firstHeader = `
    <tr>
      <th rowspan="2">Монета</th>
  `;

  let secondHeader = "<tr>";

  for (let i = 0; i < pointCount; i++) {
    const point = rows.find(r => r.points[i])?.points[i];

    firstHeader += `
      <th colspan="3">
        ${point ? formatTime(point.time) + " UTC" : "—"}
      </th>
    `;

    secondHeader += `
      <th>Цена</th>
      <th>%</th>
      <th>Сигнал</th>
    `;
  }

  firstHeader += "</tr>";
  secondHeader += "</tr>";

  tableHead.innerHTML = firstHeader + secondHeader;

  tableBody.innerHTML = rows.map(row => {
    let cells = `
      <td class="coin-name">
        ${escapeHTML(row.symbol)}
      </td>
    `;

    for (let i = 0; i < pointCount; i++) {
      const point = row.points[i];

      if (!point) {
        cells += "<td>—</td><td>—</td><td>—</td>";
        continue;
      }

      cells += `
        <td class="price">
          ${formatPrice(point.price)}
        </td>
      `;

      if (point.change === null) {
        cells += "<td>—</td><td>—</td>";
        continue;
      }

      const change = point.change;
      const signal = change > 0
        ? "BUY"
        : change < 0
          ? "SELL"
          : "NEUTRAL";

      const signalClass = change > 0
        ? "buy"
        : change < 0
          ? "sell"
          : "neutral";

      const bg = percentColor(change);
      const fg = percentTextColor(change);

      cells += `
        <td>
          <span class="percent"
            style="background:${bg};color:${fg}">
            ${formatPercent(change)}
          </span>
        </td>
        <td>
          <span class="${signalClass}">
            ${signal}
          </span>
        </td>
      `;
    }

    return `<tr>${cells}</tr>`;
  }).join("");

  coinCount.textContent = `Найдено: ${rows.length} монет`;
}

async function refreshData() {
  if (refreshTimer) clearTimeout(refreshTimer);

  updateInfo.textContent = "Получение данных Binance...";

  try {
    const market = await getMarket();

    const histories = await runLimited(
      market,
      6,
      getHistory
    );

    const rows = histories
      .filter(Boolean)
      .sort((a, b) =>
        Math.abs(b.points.at(-1)?.change || b.dailyChange) -
        Math.abs(a.points.at(-1)?.change || a.dailyChange)
      );

    renderTable(rows);

    updateInfo.textContent =
      `Обновлено: ${new Date().toISOString().replace("T", " ").slice(0, 19)} UTC`;
  } catch (error) {
    console.error(error);
    updateInfo.textContent =
      "Ошибка подключения к Binance. Повторная попытка через минуту.";
  }

  refreshTimer = setTimeout(refreshData, REFRESH_MS);
}

searchInput.addEventListener("input", () => {
  const query = searchInput.value.trim().toUpperCase();

  const filtered = currentRows.filter(row =>
    row.symbol.includes(query)
  );

  // Re-render only the matching coins.
  renderTable(filtered);
});

refreshData();
