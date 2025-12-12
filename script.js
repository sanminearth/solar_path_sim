// --- Configuration & State ---
const state = {
    lat: 23.5,     // Latitude in degrees
    day: 172,      // Day of year (1-365)
    time: 12.0,    // Hour (0-24)
    isPlaying: false,
    animSpeed: 0.02,

    // View Control
    viewAzimuth: 45, // Degrees, initial rotation
    zoom: 1.0,
    isDragging: false,
    lastMouseX: 0,
    lastPinchDist: null
};

const canvas = document.getElementById('solarCanvas');
const ctx = canvas.getContext('2d');
let animationId;

// --- Math & Astronomy Helpers ---
const D2R = Math.PI / 180;
const R2D = 180 / Math.PI;

function getDeclination(dayOfYear) {
    // Simplified segmented model to match "textbook" dates exactly
    // Spring (80): 0°, Summer (172): 23.5°, Autumn (266): 0°, Winter (355): -23.5°
    // Seasons have unequal lengths, so a pure sine wave drifts.

    const dSpring = 80;
    const dSummer = 172;
    const dAutumn = 266;
    const dWinter = 355;
    const daysInYear = 365;

    let angle = 0;

    if (dayOfYear >= dSpring && dayOfYear < dSummer) {
        // Spring to Summer (0 -> 90 degrees)
        // Duration: 172 - 80 = 92 days
        angle = ((dayOfYear - dSpring) / (dSummer - dSpring)) * 90;
    } else if (dayOfYear >= dSummer && dayOfYear < dAutumn) {
        // Summer to Autumn (90 -> 180 degrees)
        // Duration: 266 - 172 = 94 days
        angle = 90 + ((dayOfYear - dSummer) / (dAutumn - dSummer)) * 90;
    } else if (dayOfYear >= dAutumn && dayOfYear < dWinter) {
        // Autumn to Winter (180 -> 270 degrees)
        // Duration: 355 - 266 = 89 days
        angle = 180 + ((dayOfYear - dAutumn) / (dWinter - dAutumn)) * 90;
    } else {
        // Winter to Spring (270 -> 360 degrees)
        // Duration: (365 - 355) + 80 = 90 days
        let daysFromWinter = 0;
        if (dayOfYear >= dWinter) {
            daysFromWinter = dayOfYear - dWinter;
        } else {
            daysFromWinter = (daysInYear - dWinter) + dayOfYear;
        }
        const winterSegmentLength = (daysInYear - dWinter) + dSpring;
        angle = 270 + (daysFromWinter / winterSegmentLength) * 90;
    }

    return 23.5 * Math.sin(angle * D2R);
}

function getSunPosition(lat, day, time) {
    const declination = getDeclination(day);
    const hourAngle = (time - 12) * 15;

    const latRad = lat * D2R;
    const decRad = declination * D2R;
    const haRad = hourAngle * D2R;

    const sinAlt = Math.sin(latRad) * Math.sin(decRad) + Math.cos(latRad) * Math.cos(decRad) * Math.cos(haRad);
    let altRad = Math.asin(sinAlt);

    const cosAzNumerator = (Math.sin(decRad) * Math.cos(latRad) - Math.cos(decRad) * Math.sin(latRad) * Math.cos(haRad));
    const cosAz = cosAzNumerator / Math.cos(altRad);
    let azRad = Math.acos(Math.min(1, Math.max(-1, cosAz)));

    if (Math.sin(haRad) > 0) {
        azRad = 2 * Math.PI - azRad;
    }

    return {
        alt: altRad * R2D,
        az: azRad * R2D,
        dec: declination
    };
}

function getDaylightHours(lat, dec) {
    const latRad = lat * D2R;
    const decRad = dec * D2R;
    const val = -Math.tan(latRad) * Math.tan(decRad);
    if (val >= 1) return 0;
    if (val <= -1) return 24;
    const h0Rad = Math.acos(val);
    const h0Deg = h0Rad * R2D;
    return (2 * h0Deg) / 15;
}

function formatTime(decimalTime) {
    let h = Math.floor(decimalTime);
    let m = Math.floor((decimalTime - h) * 60);
    if (h < 0) h = 0; if (h > 23) h = 0;
    return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}`;
}

function getDateComponents(dayOfYear) {
    const date = new Date(2023, 0);
    date.setDate(dayOfYear);
    const m = date.getMonth() + 1;
    const d = date.getDate();
    let suffix = "";
    if (Math.abs(dayOfYear - 80) < 3) suffix = "春分";
    else if (Math.abs(dayOfYear - 172) < 3) suffix = "夏至";
    else if (Math.abs(dayOfYear - 266) < 3) suffix = "秋分";
    else if (Math.abs(dayOfYear - 355) < 3) suffix = "冬至";
    return { m, d, suffix, str: `${m}月${d}日${suffix ? ' ' + suffix : ''}` };
}

function getDayOfYearFromDate(m, d) {
    const date = new Date(2023, m - 1, d);
    const start = new Date(2023, 0, 0);
    const diff = date - start;
    const oneDay = 1000 * 60 * 60 * 24;
    let day = Math.floor(diff / oneDay);
    if (day < 1) day = 1;
    if (day > 365) day = 365;
    return day;
}

function formatAzimuth(az) {
    // Normalize to 0-360
    az = (az + 360) % 360;

    const directions = [
        { name: '北', angle: 0 },
        { name: '東', angle: 90 },
        { name: '南', angle: 180 },
        { name: '西', angle: 270 },
        { name: '北', angle: 360 } // Loop for calculation ease
    ];

    // Find closest cardinal
    let closest = directions[0];
    let minDiff = 360;

    for (let d of directions) {
        let diff = Math.abs(az - d.angle);
        if (diff < minDiff) {
            minDiff = diff;
            closest = d;
        }
    }

    if (minDiff < 0.1) return `正${closest.name}`;

    // Determine deviation direction
    let diff = az - closest.angle;

    // Handle wrap-around for Northern calculations
    if (closest.angle === 0 && az > 270) diff = az - 360;
    if (closest.angle === 360 && az < 90) diff = az;

    const absDiff = Math.abs(diff);
    const formattedDiff = absDiff.toFixed(1);

    // Determine secondary direction
    let secondary = "";
    if (closest.name === '北') secondary = diff > 0 ? '東' : '西';
    if (closest.name === '南') secondary = diff < 0 ? '東' : '西';
    if (closest.name === '東') secondary = diff < 0 ? '北' : '南';
    if (closest.name === '西') secondary = diff < 0 ? '南' : '北';

    return `${closest.name}偏${secondary}${formattedDiff}°`;
}

// --- 3D Visualization Logic ---
function project(x, y, z, width, height) {
    const scale = Math.min(width, height) * 0.35 * state.zoom;
    const viewTilt = 20 * D2R;
    const viewRot = state.viewAzimuth * D2R;

    // 1. Rotate around Y axis (Horizontal rotation)
    const rx = x * Math.cos(viewRot) - z * Math.sin(viewRot);
    const rz = x * Math.sin(viewRot) + z * Math.cos(viewRot);

    // 2. Project to 2D 
    // FIX: Subtract rx to align East/West with South-facing perspective
    // Detect mobile for offset adjustment
    const isPortrait = height > width;
    const yOffset = isPortrait ? height * 0.2 : height * 0.1; // Push down more on portrait/mobile

    const screenX = width / 2 - rx * scale;
    const screenY = height / 2 + yOffset - (y * scale) + (rz * scale * Math.sin(viewTilt));

    return { x: screenX, y: screenY };
}

function drawScene() {
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.parentElement.getBoundingClientRect();

    // Set actual size in memory (scaled to account for extra pixel density)
    canvas.width = rect.width * dpr;
    canvas.height = rect.height * dpr;

    // Scale all drawing operations by the dpr, so you don't have to worry about the difference.
    ctx.scale(dpr, dpr);

    const w = rect.width;
    const h = rect.height;

    ctx.clearRect(0, 0, w, h);

    const solarData = getSunPosition(state.lat, state.day, state.time);
    const dec = solarData.dec;
    const altRad = solarData.alt * D2R;
    const azRad = solarData.az * D2R;

    const sunX = Math.cos(altRad) * Math.sin(azRad);
    const sunZ = Math.cos(altRad) * Math.cos(azRad);
    const sunY = Math.sin(altRad);

    // Horizon
    ctx.beginPath();
    for (let i = 0; i <= 360; i += 5) {
        const rad = i * D2R;
        const pos = project(Math.sin(rad), 0, Math.cos(rad), w, h);
        if (i === 0) ctx.moveTo(pos.x, pos.y); else ctx.lineTo(pos.x, pos.y);
    }
    ctx.fillStyle = "rgba(71, 85, 105, 0.3)"; ctx.fill();
    ctx.strokeStyle = "rgba(148, 163, 184, 0.5)"; ctx.lineWidth = 1; ctx.stroke();

    // Directions
    const dirs = [
        { label: 'N', x: 0, z: 1.1, color: '#f87171' },
        { label: 'S', x: 0, z: -1.1, color: '#94a3b8' },
        { label: 'E', x: 1.1, z: 0, color: '#94a3b8' },
        { label: 'W', x: -1.1, z: 0, color: '#94a3b8' }
    ];
    // Increased font size for directions
    const dirFontSize = w < 768 ? 16 : 24;
    ctx.font = `bold ${dirFontSize}px monospace`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    dirs.forEach(d => {
        const pos = project(d.x, 0, d.z, w, h);
        ctx.fillStyle = d.color; ctx.fillText(d.label, pos.x, pos.y);
        ctx.beginPath();
        const center = project(0, 0, 0, w, h);
        const end = project(d.x * 0.9, 0, d.z * 0.9, w, h);
        ctx.moveTo(center.x, center.y); ctx.lineTo(end.x, end.y);
        ctx.strokeStyle = "rgba(148, 163, 184, 0.2)"; ctx.stroke();
    });

    // NEW: Draw Meridian (North -> Zenith -> South)
    ctx.beginPath();
    for (let i = 0; i <= 180; i += 5) {
        const rad = i * D2R;
        const mz = Math.cos(rad);
        const my = Math.sin(rad);
        const mx = 0;

        const pos = project(mx, my, mz, w, h);
        if (i === 0) ctx.moveTo(pos.x, pos.y);
        else ctx.lineTo(pos.x, pos.y);
    }
    ctx.strokeStyle = "rgba(148, 163, 184, 0.4)";
    ctx.setLineDash([4, 4]);
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.setLineDash([]);

    // Solar Path (Background - Dashed)
    const pathPoints = [];
    const latRad = state.lat * D2R;
    const decRad = dec * D2R;
    for (let t = 0; t <= 24; t += 0.25) {
        const hAng = (t - 12) * 15 * D2R;
        const sAlt = Math.sin(latRad) * Math.sin(decRad) + Math.cos(latRad) * Math.cos(decRad) * Math.cos(hAng);
        const tAlt = Math.asin(sAlt);
        const cAzNum = (Math.sin(decRad) * Math.cos(latRad) - Math.cos(decRad) * Math.sin(latRad) * Math.cos(hAng));
        const cAz = cAzNum / Math.cos(tAlt);
        let tAz = Math.acos(Math.min(1, Math.max(-1, cAz)));
        if (Math.sin(hAng) > 0) tAz = 2 * Math.PI - tAz;
        const px = Math.cos(tAlt) * Math.sin(tAz);
        const pz = Math.cos(tAlt) * Math.cos(tAz);
        const py = Math.sin(tAlt);
        pathPoints.push({ pos: project(px, py, pz, w, h), isVisible: py >= -0.025 });
    }

    // Path Background (Dashed)
    ctx.beginPath(); ctx.setLineDash([5, 5]);
    pathPoints.forEach((p, i) => { if (i === 0) ctx.moveTo(p.pos.x, p.pos.y); else ctx.lineTo(p.pos.x, p.pos.y); });
    ctx.strokeStyle = "rgba(250, 204, 21, 0.3)"; ctx.lineWidth = 1; ctx.stroke(); ctx.setLineDash([]);

    // === LAYER ORDER FIX: Shadow -> Stick -> Path Foreground ===

    // Stick (Height set to 0.15)
    const stickHeight = 0.15;
    const base = project(0, 0, 0, w, h);
    const top = project(0, stickHeight, 0, w, h);

    // Shadow
    if (sunY > 0) {
        const physicalShadowLen = stickHeight / Math.tan(altRad);
        const cappedShadowLen = Math.min(physicalShadowLen, 0.95);

        const norm = Math.sqrt(sunX * sunX + sunZ * sunZ);
        const shadowX = -(sunX / norm) * cappedShadowLen;
        const shadowZ = -(sunZ / norm) * cappedShadowLen;

        const shadowEnd = project(shadowX, 0, shadowZ, w, h);

        // Draw Shadow Line (Before Stick)
        ctx.beginPath();
        ctx.moveTo(base.x, base.y);
        ctx.lineTo(shadowEnd.x, shadowEnd.y);
        ctx.strokeStyle = "rgba(0,0,0,0.6)";
        ctx.lineWidth = 4;
        ctx.stroke();
    }

    // Draw Stick (Before Path Foreground)
    ctx.beginPath(); ctx.moveTo(base.x, base.y); ctx.lineTo(top.x, top.y);
    ctx.strokeStyle = "#ef4444"; ctx.lineWidth = 3; ctx.stroke();

    // Path Foreground (Solid)
    ctx.beginPath(); let isDrawing = false;
    pathPoints.forEach((p, i) => {
        if (p.isVisible) { if (!isDrawing) { ctx.moveTo(p.pos.x, p.pos.y); isDrawing = true; } else { ctx.lineTo(p.pos.x, p.pos.y); } }
        else { isDrawing = false; }
    });
    ctx.strokeStyle = "#facc15"; ctx.lineWidth = 2; ctx.stroke();

    // Draw Zenith Point
    const zenithPos = project(0, 1, 0, w, h);
    ctx.fillStyle = "#38bdf8";
    ctx.beginPath();
    ctx.arc(zenithPos.x, zenithPos.y, 2, 0, Math.PI * 2);
    ctx.fill();
    // Moved text higher (-30) to avoid overlapping with solar path
    ctx.fillText("Z (天頂)", zenithPos.x, zenithPos.y - 30);

    // Sun
    const sunPos = project(sunX, sunY, sunZ, w, h);
    const isBelow = sunY < -0.05;
    const grad = ctx.createRadialGradient(sunPos.x, sunPos.y, 2, sunPos.x, sunPos.y, 15);
    if (isBelow) { grad.addColorStop(0, "rgba(255, 255, 255, 0.5)"); grad.addColorStop(1, "rgba(250, 204, 21, 0)"); }
    else { grad.addColorStop(0, "white"); grad.addColorStop(0.4, "#facc15"); grad.addColorStop(1, "rgba(250, 204, 21, 0)"); }
    ctx.fillStyle = grad; ctx.beginPath(); ctx.arc(sunPos.x, sunPos.y, 15, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = isBelow ? "rgba(255, 255, 255, 0.6)" : "#fff"; ctx.beginPath(); ctx.arc(sunPos.x, sunPos.y, 4, 0, Math.PI * 2); ctx.fill();

    // 7. Draw Info Overlay (HUD) - Table Style
    ctx.save();

    const isMobile = w < 768; // Simple mobile check

    // Responsive Settings
    const padding = isMobile ? 8 : 15;
    const lineHeight = isMobile ? 18 : 30;
    const labelX = isMobile ? 10 : 20;
    // const valueX = 140; // Unused
    const boxWidth = isMobile ? 160 : 280;
    const fontSize = isMobile ? 11 : 14;
    const valueFontSize = isMobile ? 12 : 15;

    const startY = 20;
    const boxHeight = 4 * lineHeight + padding * 2; // Adjusted padding calculation

    // Background Box
    ctx.fillStyle = "rgba(15, 23, 42, 0.8)"; // Slate-900 with opacity
    ctx.strokeStyle = "rgba(56, 189, 248, 0.3)"; // Sky-400 border faint
    ctx.lineWidth = 1;

    // Rounded Rect
    ctx.beginPath();
    if (ctx.roundRect) {
        ctx.roundRect(10, 10, boxWidth, boxHeight, 12);
    } else {
        ctx.rect(10, 10, boxWidth, boxHeight); // Fallback
    }
    ctx.fill();
    ctx.stroke();

    // Text Settings
    ctx.textBaseline = "middle";

    // Helper to draw row
    function drawRow(index, label, value, color) {
        const y = startY + (index * lineHeight) + padding; // Center in row based on padding

        // Label
        ctx.fillStyle = "#94a3b8"; // Slate-400
        ctx.textAlign = "left";
        ctx.font = `${fontSize}px 'Noto Sans TC', sans-serif`;
        ctx.fillText(label, labelX + 10, y);

        // Value
        ctx.fillStyle = color;
        ctx.textAlign = "right";
        ctx.font = `bold ${valueFontSize}px monospace`; // Monospace for alignment
        ctx.fillText(value, labelX + boxWidth - (isMobile ? 15 : 30), y);
    }

    const shadowAz = (solarData.az + 180) % 360;
    const shadowText = (solarData.alt > 0) ? formatAzimuth(shadowAz) : "無";

    const dateInfo = getDateComponents(state.day);
    drawRow(0, "📅 日期", dateInfo.str, "#38bdf8");
    drawRow(1, "🕒 時間", formatTime(state.time), "#facc15");
    drawRow(2, "📍 緯度", `${Math.abs(state.lat)}° ${state.lat >= 0 ? 'N' : 'S'}`, "#e2e8f0");
    drawRow(3, "👻 影子方位", shadowText, "#f472b6");

    ctx.restore();

    updateUI(solarData, dec);
}

function updateUI(solarData, dec) {
    document.getElementById('dispAlt').innerText = solarData.alt.toFixed(1) + "°";
    document.getElementById('dispAz').innerText = solarData.az.toFixed(1) + "°";
    const hours = getDaylightHours(state.lat, dec);
    const h = Math.floor(hours); const m = Math.round((hours - h) * 60);
    document.getElementById('dispDaylight').innerText = `${h}h ${m}m`;
    document.getElementById('dispShadow').innerText = (solarData.alt <= 0.1) ? "∞" : (1 / Math.tan(solarData.alt * D2R)).toFixed(2);

    // Update latitude input
    const latInput = document.getElementById('manualLat');
    if (document.activeElement !== latInput) {
        latInput.value = Math.abs(state.lat);
    }
    const latSuffix = document.getElementById('latSuffix');
    if (state.lat > 0) latSuffix.innerText = "N";
    else if (state.lat < 0) latSuffix.innerText = "S";
    else latSuffix.innerText = "";

    // Update date inputs
    const dateInfo = getDateComponents(state.day);
    const mInput = document.getElementById('inputMonth');
    const dInput = document.getElementById('inputDay');

    if (document.activeElement !== mInput && document.activeElement !== dInput) {
        mInput.value = dateInfo.m.toString();
        dInput.value = dateInfo.d.toString();
    }

    // Update suffix text (solar term)
    document.getElementById('dateSuffix').innerText = dateInfo.suffix;

    // Update Time inputs
    const tHInput = document.getElementById('inputHour');
    const tMInput = document.getElementById('inputMinute');

    if (document.activeElement !== tHInput && document.activeElement !== tMInput) {
        let hVal = Math.floor(state.time);
        let mVal = Math.floor((state.time - hVal) * 60);
        tHInput.value = hVal.toString().padStart(2, '0');
        tMInput.value = mVal.toString().padStart(2, '0');
    }

    updateActiveButton('.lat-tag', state.lat);
    updateActiveButton('.date-tag', state.day, 2);
}

// Helper to update active status for different button groups
function updateActiveButton(selector, currentValue, tolerance = 0.1) {
    const btns = document.querySelectorAll(selector);
    btns.forEach(btn => {
        let btnValue;
        if (selector.includes('lat')) btnValue = parseFloat(btn.dataset.lat);
        else btnValue = parseInt(btn.dataset.day);

        if (Math.abs(btnValue - currentValue) < tolerance) {
            btn.classList.add('btn-active');
            btn.classList.remove('bg-slate-800', 'text-slate-300', 'border-slate-600');
        } else {
            btn.classList.remove('btn-active');
            btn.classList.add('bg-slate-800', 'text-slate-300', 'border-slate-600');
        }
    });
}

window.setLat = function (val) {
    updateLatitude(val);
}

window.setDate = function (val) {
    state.day = val;
    document.getElementById('inputDate').value = state.day;
    drawScene();
}

window.setTime = function (val) {
    state.time = val;
    document.getElementById('inputTime').value = state.time;
    drawScene();
}

function updateLatitude(newLat) {
    state.lat = newLat;
    document.getElementById('inputLat').value = state.lat;
    drawScene();
}

function updateDateFromInputs() {
    const mStr = document.getElementById('inputMonth').value;
    const dStr = document.getElementById('inputDay').value;

    const m = parseInt(mStr);
    const d = parseInt(dStr);

    if (isNaN(m) || isNaN(d)) return;
    if (m < 1 || m > 12) return;
    if (d < 1 || d > 31) return;

    const newDay = getDayOfYearFromDate(m, d);
    state.day = newDay;
    document.getElementById('inputDate').value = state.day;
    drawScene();
}

function updateTimeFromInputs() {
    const hStr = document.getElementById('inputHour').value;
    const mStr = document.getElementById('inputMinute').value;

    let h = parseInt(hStr);
    let m = parseInt(mStr);

    if (isNaN(h)) h = 0;
    if (isNaN(m)) m = 0;

    // Constrain
    if (h < 0) h = 0; if (h > 23) h = 23;
    if (m < 0) m = 0; if (m > 59) m = 59;

    const decimalTime = h + m / 60.0;
    state.time = decimalTime;
    document.getElementById('inputTime').value = state.time;
    drawScene();
}

// Listeners
document.getElementById('inputLat').addEventListener('input', (e) => updateLatitude(parseFloat(e.target.value)));

// Manual Latitude Input Listener
const manualLatInput = document.getElementById('manualLat');
manualLatInput.addEventListener('input', (e) => {
    let val = parseFloat(e.target.value);
    if (isNaN(val)) return;
    if (val > 90) val = 90;
    if (val < -90) val = -90;
    updateLatitude(val);
});
manualLatInput.addEventListener('focus', (e) => e.target.select());
manualLatInput.addEventListener('blur', (e) => { e.target.value = Math.abs(state.lat); });
manualLatInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') e.target.blur(); });

// Manual Date Input Listeners
const mInput = document.getElementById('inputMonth');
const dInput = document.getElementById('inputDay');

let isAutoSwitching = false;

function handleDateFocus(e) {
    // Always select text on focus instead of clearing
    e.target.select();
}

mInput.addEventListener('focus', handleDateFocus);
dInput.addEventListener('focus', handleDateFocus);

// Auto-jump logic
mInput.addEventListener('input', (e) => {
    if (mInput.value.length >= 2) {
        updateDateFromInputs();
        isAutoSwitching = true;
        dInput.focus();
        isAutoSwitching = false;
    } else {
        updateDateFromInputs();
    }
});

// Force remove leading zero on blur for Month
mInput.addEventListener('blur', (e) => {
    const dateInfo = getDateComponents(state.day);
    mInput.value = dateInfo.m.toString();
});

// Auto-confirm logic for Day (blur after 2 digits)
dInput.addEventListener('input', (e) => {
    updateDateFromInputs();
    if (dInput.value.length >= 2) {
        dInput.blur(); // Auto confirm/blur
    }
});

// Force remove leading zero on blur for Day (Applied same setting)
dInput.addEventListener('blur', (e) => {
    const dateInfo = getDateComponents(state.day);
    dInput.value = dateInfo.d.toString();
});

// Manual Time Input Listeners
const tHInput = document.getElementById('inputHour');
const tMInput = document.getElementById('inputMinute');

function handleTimeFocus(e) { e.target.select(); }
tHInput.addEventListener('focus', handleTimeFocus);
tMInput.addEventListener('focus', handleTimeFocus);

tHInput.addEventListener('input', (e) => {
    if (tHInput.value.length >= 2) {
        updateTimeFromInputs();
        tMInput.focus();
    } else {
        updateTimeFromInputs();
    }
});
tHInput.addEventListener('blur', (e) => {
    // Format padding on blur
    let val = parseInt(tHInput.value);
    if (!isNaN(val)) tHInput.value = val.toString().padStart(2, '0');
});

tMInput.addEventListener('input', (e) => {
    updateTimeFromInputs();
    if (tMInput.value.length >= 2) {
        tMInput.blur();
    }
});
tMInput.addEventListener('blur', (e) => {
    let val = parseInt(tMInput.value);
    if (!isNaN(val)) tMInput.value = val.toString().padStart(2, '0');
});

document.getElementById('inputDate').addEventListener('input', (e) => { state.day = parseInt(e.target.value); drawScene(); });
document.getElementById('inputTime').addEventListener('input', (e) => { state.time = parseFloat(e.target.value); drawScene(); });

const playBtn = document.getElementById('playBtn');
const playIcon = document.getElementById('playIcon'); // No text element anymore

playBtn.addEventListener('click', () => {
    state.isPlaying = !state.isPlaying;
    if (state.isPlaying) {
        playIcon.innerText = "⏸";
        playIcon.classList.remove("ml-1"); // Remove offset for symmetric pause icon
        playBtn.title = "暫停";
        animate();
    } else {
        playIcon.innerText = "▶";
        playIcon.classList.add("ml-1"); // Add offset for asymmetric play icon
        playBtn.title = "自動播放";
        cancelAnimationFrame(animationId);
    }
});

function animate() {
    if (!state.isPlaying) return;
    state.time += state.animSpeed; if (state.time >= 24) state.time = 0;
    document.getElementById('inputTime').value = state.time;
    drawScene();
    animationId = requestAnimationFrame(animate);
}

window.addEventListener('resize', drawScene);

// --- Mouse/Touch Interaction for Rotation ---

function startDrag(x) {
    state.isDragging = true;
    state.lastMouseX = x;
}

function moveDrag(x) {
    if (!state.isDragging) return;
    const delta = x - state.lastMouseX;
    state.viewAzimuth += delta * 0.5; // Sensitivity
    state.lastMouseX = x;
    drawScene();
}

function endDrag() {
    state.isDragging = false;
}

// Mouse Events
canvas.addEventListener('mousedown', e => startDrag(e.clientX));
window.addEventListener('mousemove', e => moveDrag(e.clientX));
window.addEventListener('mouseup', endDrag);

// Touch Events
canvas.addEventListener('touchstart', e => {
    if (e.touches.length === 1) {
        startDrag(e.touches[0].clientX);
    } else if (e.touches.length === 2) {
        // Pinch start
        const dx = e.touches[0].clientX - e.touches[1].clientX;
        const dy = e.touches[0].clientY - e.touches[1].clientY;
        state.lastPinchDist = Math.sqrt(dx * dx + dy * dy);
    }
}, { passive: false });

window.addEventListener('touchmove', e => {
    if (e.touches.length === 1 && state.isDragging) {
        moveDrag(e.touches[0].clientX);
    } else if (e.touches.length === 2 && state.lastPinchDist) {
        // Pinch move
        const dx = e.touches[0].clientX - e.touches[1].clientX;
        const dy = e.touches[0].clientY - e.touches[1].clientY;
        const dist = Math.sqrt(dx * dx + dy * dy);

        const delta = dist - state.lastPinchDist;
        state.zoom += delta * 0.005; // Zoom sensitivity

        // Clamp zoom
        state.zoom = Math.max(0.5, Math.min(3.0, state.zoom));

        state.lastPinchDist = dist;
        drawScene();

        e.preventDefault(); // Prevent page scale
    }
}, { passive: false });

window.addEventListener('touchend', e => {
    endDrag();
    if (e.touches.length < 2) {
        state.lastPinchDist = null;
    }
});

drawScene();
