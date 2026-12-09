// Biến động trong nội dung: {{date}} {{day}} {{month}} {{year}} {{weekday}} {{time}} {{datetime}}
// Cộng/trừ ngày: {{date+1}} (ngày mai), {{weekday-1}} (hôm qua)...
const WEEK = ['Chủ Nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'];
const WD = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

function parts(date, tz) {
  const f = new Intl.DateTimeFormat('en-GB', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false, weekday: 'short',
  });
  const p = Object.fromEntries(f.formatToParts(date).map((x) => [x.type, x.value]));
  return { y: p.year, m: p.month, d: p.day, hh: p.hour === '24' ? '00' : p.hour, mm: p.minute, wd: WD[p.weekday] };
}

function render(text, tz, now = new Date()) {
  return String(text || '').replace(
    /\{\{\s*(datetime|date|day|month|year|weekday|time)\s*([+-]\s*\d+)?\s*\}\}/gi,
    (_, key, off) => {
      const days = off ? parseInt(off.replace(/\s/g, ''), 10) : 0;
      const p = parts(new Date(now.getTime() + days * 864e5), tz);
      switch (key.toLowerCase()) {
        case 'date': return `${p.d}/${p.m}/${p.y}`;
        case 'day': return p.d;
        case 'month': return p.m;
        case 'year': return p.y;
        case 'weekday': return WEEK[p.wd];
        case 'time': return `${p.hh}:${p.mm}`;
        default: return `${p.hh}:${p.mm} ${p.d}/${p.m}/${p.y}`;
      }
    }
  );
}

module.exports = { parts, render, WEEK };
