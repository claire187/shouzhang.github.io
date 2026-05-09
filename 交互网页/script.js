const controls = {
  temperature: document.getElementById("temperature"),
  saturation: document.getElementById("saturation"),
  brightness: document.getElementById("brightness"),
  weatherIntensity: document.getElementById("weatherIntensity"),
  volume: document.getElementById("volume"),
};

const environmentToggles = Array.from(document.querySelectorAll(".environment-toggle"));

const outputs = {
  temperature: document.getElementById("temperatureValue"),
  saturation: document.getElementById("saturationValue"),
  brightness: document.getElementById("brightnessValue"),
  weatherIntensity: document.getElementById("weatherIntensityValue"),
  volume: document.getElementById("volumeValue"),
};

const mainImage = document.getElementById("mainImage");
const temperatureOverlay = document.getElementById("temperatureOverlay");
const stageWrapper = document.getElementById("stageWrapper");
const hudEnvironment = document.getElementById("hudEnvironment");
const hudSound = document.getElementById("hudSound");
const soundSummary = document.getElementById("soundSummary");
const weatherCanvas = document.getElementById("weatherCanvas");
const lightFlash = document.getElementById("lightFlash");
const resetButton = document.getElementById("resetButton");
const audioToggle = document.getElementById("audioToggle");

const ctx = weatherCanvas.getContext("2d");
const urlParams = new URLSearchParams(window.location.search);

const labels = {
  wind: "风",
  snow: "雪",
  rain: "雨",
  cloud: "阴云",
};

const defaults = {
  temperature: 0,
  saturation: 100,
  brightness: 100,
  weatherIntensity: 55,
  volume: 65,
};

const effectState = {
  wind: [],
  snow: [],
  snowDrift: [],
  rain: [],
  cloud: [],
};

const audioState = {
  context: null,
  masterGain: null,
  soundGain: null,
  isPlaying: false,
  generators: [],
};

let lastTime = 0;

function clampNumber(value, min, max) {
  if (Number.isNaN(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function hasUrlOverrides() {
  const keys = ["temperature", "saturation", "brightness", "intensity", "volume", "env"];
  return keys.some((key) => urlParams.has(key));
}

function getSelectedEnvironments() {
  return environmentToggles.filter((toggle) => toggle.checked).map((toggle) => toggle.value);
}

function applySettingsFromUrl() {
  const temperature = clampNumber(Number(urlParams.get("temperature")), -100, 100);
  const saturation = clampNumber(Number(urlParams.get("saturation")), 0, 200);
  const brightness = clampNumber(Number(urlParams.get("brightness")), 50, 170);
  const intensity = clampNumber(Number(urlParams.get("intensity")), 0, 100);
  const volume = clampNumber(Number(urlParams.get("volume")), 0, 100);

  const envRaw = (urlParams.get("env") || "").trim();
  const envSet = new Set(
    envRaw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
  );

  controls.temperature.value = String(Number.isNaN(Number(urlParams.get("temperature"))) ? defaults.temperature : temperature);
  controls.saturation.value = String(Number.isNaN(Number(urlParams.get("saturation"))) ? defaults.saturation : saturation);
  controls.brightness.value = String(Number.isNaN(Number(urlParams.get("brightness"))) ? defaults.brightness : brightness);
  controls.weatherIntensity.value = String(Number.isNaN(Number(urlParams.get("intensity"))) ? defaults.weatherIntensity : intensity);
  controls.volume.value = String(Number.isNaN(Number(urlParams.get("volume"))) ? defaults.volume : volume);

  environmentToggles.forEach((toggle) => {
    toggle.checked = envSet.has(toggle.value);
  });
}

function rgbToHsl(r, g, b) {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  switch (max) {
    case r:
      h = (g - b) / d + (g < b ? 6 : 0);
      break;
    case g:
      h = (b - r) / d + 2;
      break;
    case b:
      h = (r - g) / d + 4;
      break;
  }
  h /= 6;
  return { h, s, l };
}

function autoInitFromImage() {
  // 通过采样主图像素，粗略估算亮度/饱和度，给出“基于图片”的初始值
  try {
    const canvas = document.createElement("canvas");
    const ctx2 = canvas.getContext("2d", { willReadFrequently: true });
    const w = Math.max(64, Math.floor(mainImage.naturalWidth / 10));
    const h = Math.max(64, Math.floor(mainImage.naturalHeight / 10));
    canvas.width = w;
    canvas.height = h;
    ctx2.drawImage(mainImage, 0, 0, w, h);
    const { data } = ctx2.getImageData(0, 0, w, h);

    let lSum = 0;
    let sSum = 0;
    let count = 0;

    // 每隔 4 像素采样一次，速度更快
    const step = 16;
    for (let i = 0; i < data.length; i += step) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const { s, l } = rgbToHsl(r, g, b);
      lSum += l;
      sSum += s;
      count += 1;
    }

    const lAvg = count ? lSum / count : 0.5;
    const sAvg = count ? sSum / count : 0.4;

    // 将图片平均亮度映射到亮度滑杆（更暗就更高一点，更亮就更低一点）
    const brightness = clampNumber(Math.round(100 + (0.5 - lAvg) * 60), 50, 170);
    // 将图片平均饱和度映射到饱和度滑杆（更灰就略提升，更饱和就接近原值）
    const saturation = clampNumber(Math.round(80 + sAvg * 140), 0, 200);

    controls.brightness.value = String(brightness);
    controls.saturation.value = String(saturation);
    controls.temperature.value = String(defaults.temperature);
    controls.weatherIntensity.value = String(defaults.weatherIntensity);
    controls.volume.value = String(defaults.volume);
  } catch (error) {
    // 若采样失败，则保持默认值
  }
}

function getIntensityScale() {
  return Number(controls.weatherIntensity.value) / 100;
}

function resizeCanvas() {
  const rect = weatherCanvas.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  weatherCanvas.width = rect.width * dpr;
  weatherCanvas.height = rect.height * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  createEnvironmentParticles();
}

function createEnvironmentParticles() {
  const width = weatherCanvas.clientWidth;
  const height = weatherCanvas.clientHeight;
  const intensity = getIntensityScale();
  const selected = getSelectedEnvironments();

  effectState.wind = selected.includes("wind")
    ? Array.from({ length: Math.round(18 + intensity * 48) }, () => ({
        x: Math.random() * width,
        y: Math.random() * height,
        len: 60 + Math.random() * 130,
        speed: 140 + Math.random() * 220 + intensity * 150,
        alpha: 0.04 + Math.random() * 0.12,
      }))
    : [];

  effectState.rain = selected.includes("rain")
    ? Array.from({ length: Math.round(80 + intensity * 190) }, () => ({
        x: Math.random() * width,
        y: Math.random() * height,
        len: 10 + Math.random() * 24,
        speed: 340 + Math.random() * 420 + intensity * 180,
        drift: 30 + Math.random() * 70 + (selected.includes("wind") ? 35 : 0),
        alpha: 0.18 + Math.random() * 0.35,
      }))
    : [];

  effectState.snow = selected.includes("snow")
    ? Array.from({ length: Math.round(70 + intensity * 150) }, () => ({
        x: Math.random() * width,
        y: Math.random() * height,
        radius: 0.5 + Math.random() * 0.95,
        speed: 62 + Math.random() * 82 + intensity * 36,
        drift: 120 + Math.random() * 190 + (selected.includes("wind") ? 120 : 55),
        wobble: Math.random() * Math.PI * 2,
        alpha: 0.24 + Math.random() * 0.34,
      }))
    : [];

  effectState.snowDrift = selected.includes("snow")
    ? Array.from({ length: Math.round(18 + intensity * 34) }, () => ({
        x: Math.random() * width,
        y: height * (0.68 + Math.random() * 0.28),
        len: 40 + Math.random() * 120,
        speed: 180 + Math.random() * 260 + intensity * 120,
        alpha: 0.04 + Math.random() * 0.1,
      }))
    : [];

  effectState.cloud = selected.includes("cloud")
    ? Array.from({ length: Math.round(3 + intensity * 5) }, () => {
        const lumpCount = 4 + Math.floor(Math.random() * 4);
        return {
          x: Math.random() * width,
          y: height * (0.06 + Math.random() * 0.2),
          width: 170 + Math.random() * 240 + intensity * 120,
          height: 55 + Math.random() * 90,
          speed: 4 + Math.random() * 10 + (selected.includes("wind") ? 10 : 0),
          alpha: 0.28 + Math.random() * 0.22 + intensity * 0.12,
          lumps: Array.from({ length: lumpCount }, (_, index) => ({
            offsetX: ((index / Math.max(lumpCount - 1, 1)) - 0.5) * (0.5 + Math.random() * 0.35),
            offsetY: -0.08 + Math.random() * 0.18,
            radius: 0.55 + Math.random() * 0.35,
            opacity: 0.72 + Math.random() * 0.24,
          })),
        };
      })
    : [];
}

function getEnvironmentDescription(selected) {
  if (!selected.length) return "无";
  return selected.map((item) => labels[item]).join("、");
}

function getAutoSoundSummary(selected) {
  if (!selected.length) return "未勾选环境时，仅保留静态画面。";
  const soundParts = [];
  if (selected.includes("wind")) soundParts.push("呼啸风声");
  if (selected.includes("rain")) soundParts.push("连续雨声");
  if (selected.includes("snow")) soundParts.push("斜向风雪声");
  if (selected.includes("cloud")) soundParts.push("低沉阴云氛围");
  return `当前会自动混合：${soundParts.join(" + ")}。`;
}

function updateStageBackground(selected) {
  const topColor = selected.includes("cloud") ? "#727f8d" : selected.includes("snow") ? "#b6c7d9" : selected.includes("rain") ? "#4d6480" : "#315f8d";
  const midColor = selected.includes("cloud") ? "#2b3643" : selected.includes("snow") ? "#435569" : selected.includes("rain") ? "#17212e" : selected.includes("wind") ? "#1d2d3c" : "#16283d";
  const endColor = selected.includes("cloud") ? "#10151d" : selected.includes("snow") ? "#131b25" : "#0b1018";
  stageWrapper.style.background = `radial-gradient(circle at top, ${topColor} 0%, ${midColor} 48%, ${endColor} 100%)`;
}

function updateVisuals() {
  const temperature = Number(controls.temperature.value);
  const saturation = Number(controls.saturation.value);
  const brightness = Number(controls.brightness.value);
  const weatherIntensity = Number(controls.weatherIntensity.value);
  const volume = Number(controls.volume.value);
  const selected = getSelectedEnvironments();

  outputs.temperature.textContent = `${temperature > 0 ? "+" : ""}${temperature}`;
  outputs.saturation.textContent = `${saturation}%`;
  outputs.brightness.textContent = `${brightness}%`;
  outputs.weatherIntensity.textContent = `${weatherIntensity}%`;
  outputs.volume.textContent = `${volume}%`;

  const environmentDarken =
    (selected.includes("rain") ? 0.16 : 0) +
    (selected.includes("cloud") ? 0.12 : 0) -
    (selected.includes("snow") ? 0.05 : 0);

  const snowBrightnessLift = selected.includes("snow") ? 0.08 : 0;
  const snowSaturationFactor = selected.includes("snow") ? 0.9 : 1;
  const finalBrightness = Math.max(0.55, brightness / 100 - environmentDarken + snowBrightnessLift);
  mainImage.style.filter = `saturate(${saturation * snowSaturationFactor}%) brightness(${finalBrightness})`;

  const absTemperature = Math.min(Math.abs(temperature), 100);
  if (temperature > 0) {
    temperatureOverlay.style.background = `linear-gradient(180deg, rgba(255, 190, 92, ${0.12 + absTemperature / 240}), rgba(255, 120, 48, ${0.06 + absTemperature / 280}))`;
    temperatureOverlay.style.opacity = String(0.2 + absTemperature / 140);
  } else if (temperature < 0) {
    temperatureOverlay.style.background = `linear-gradient(180deg, rgba(96, 185, 255, ${0.12 + absTemperature / 240}), rgba(44, 116, 255, ${0.06 + absTemperature / 280}))`;
    temperatureOverlay.style.opacity = String(0.2 + absTemperature / 140);
  } else {
    temperatureOverlay.style.opacity = "0";
    temperatureOverlay.style.background = "transparent";
  }

  updateStageBackground(selected);
  hudEnvironment.textContent = `环境：${getEnvironmentDescription(selected)}`;
  soundSummary.textContent = getAutoSoundSummary(selected);

  if (!audioState.isPlaying) {
    hudSound.textContent = "音效：未播放";
  } else {
    hudSound.textContent = selected.length ? `音效：${getEnvironmentDescription(selected)}` : "音效：静音";
  }
}

function drawClearGlow(width, height, intensity) {
  const gradient = ctx.createRadialGradient(width * 0.18, height * 0.2, 20, width * 0.18, height * 0.2, width * 0.5);
  gradient.addColorStop(0, `rgba(255, 220, 150, ${0.18 + intensity * 0.2})`);
  gradient.addColorStop(1, "rgba(255, 220, 150, 0)");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, width, height);
}

function drawFrame(timestamp) {
  const width = weatherCanvas.clientWidth;
  const height = weatherCanvas.clientHeight;
  const dt = lastTime ? (timestamp - lastTime) / 1000 : 0.016;
  const intensity = getIntensityScale();
  const selected = getSelectedEnvironments();
  lastTime = timestamp;

  ctx.clearRect(0, 0, width, height);

  if (!selected.length) {
    drawClearGlow(width, height, intensity);
  }

  effectState.rain.forEach((drop) => {
    drop.x += drop.drift * dt;
    drop.y += drop.speed * dt;

    if (drop.y > height + drop.len || drop.x > width + 40) {
      drop.y = -drop.len;
      drop.x = Math.random() * width * 0.95;
    }

    ctx.globalAlpha = drop.alpha;
    ctx.strokeStyle = "rgba(198, 224, 255, 0.7)";
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(drop.x, drop.y);
    ctx.lineTo(drop.x - drop.drift * 0.1, drop.y - drop.len);
    ctx.stroke();
  });

  if (selected.includes("cloud")) {
    const topShade = ctx.createLinearGradient(0, 0, 0, height * 0.42);
    topShade.addColorStop(0, `rgba(32, 38, 46, ${0.24 + intensity * 0.22})`);
    topShade.addColorStop(1, "rgba(32, 38, 46, 0)");
    ctx.fillStyle = topShade;
    ctx.fillRect(0, 0, width, height * 0.45);
  }

  effectState.cloud.forEach((cloud) => {
    cloud.x += cloud.speed * dt;
    if (cloud.x - cloud.width > width) {
      cloud.x = -cloud.width;
      cloud.y = height * (0.06 + Math.random() * 0.2);
    }

    cloud.lumps.forEach((lump) => {
      const centerX = cloud.x + cloud.width * lump.offsetX;
      const centerY = cloud.y + cloud.height * lump.offsetY;
      const radius = cloud.height * lump.radius;
      const gradient = ctx.createRadialGradient(centerX, centerY, radius * 0.2, centerX, centerY, radius);
      gradient.addColorStop(0, `rgba(78, 87, 100, ${cloud.alpha * lump.opacity})`);
      gradient.addColorStop(0.68, `rgba(56, 64, 76, ${cloud.alpha * 0.55})`);
      gradient.addColorStop(1, "rgba(46, 54, 66, 0)");
      ctx.fillStyle = gradient;
      ctx.beginPath();
      ctx.arc(centerX, centerY, radius, 0, Math.PI * 2);
      ctx.fill();
    });
  });

  effectState.snow.forEach((flake) => {
    flake.wobble += dt * 2.4;
    flake.x += flake.drift * dt + Math.sin(flake.wobble) * 10 * dt;
    flake.y += flake.speed * dt;

    if (flake.y > height + 10) {
      flake.y = -10;
      flake.x = -20 - Math.random() * width * 0.2;
    }

    if (flake.x < -40) flake.x = width * 0.1;
    if (flake.x > width + 30) flake.x = -30;

    ctx.globalAlpha = flake.alpha;
    ctx.fillStyle = "rgba(243, 248, 255, 0.96)";
    ctx.beginPath();
    ctx.arc(flake.x, flake.y, flake.radius, 0, Math.PI * 2);
    ctx.fill();
  });

  effectState.snowDrift.forEach((stream) => {
    stream.x += stream.speed * dt;
    if (stream.x - stream.len > width) {
      stream.x = -stream.len;
      stream.y = height * (0.68 + Math.random() * 0.28);
    }

    const gradient = ctx.createLinearGradient(stream.x - stream.len, stream.y, stream.x, stream.y);
    gradient.addColorStop(0, "rgba(255,255,255,0)");
    gradient.addColorStop(1, `rgba(235,245,255,${stream.alpha + intensity * 0.08})`);
    ctx.globalAlpha = 1;
    ctx.strokeStyle = gradient;
    ctx.lineWidth = 1.2 + intensity * 1.2;
    ctx.beginPath();
    ctx.moveTo(stream.x - stream.len, stream.y);
    ctx.lineTo(stream.x, stream.y);
    ctx.stroke();
  });

  effectState.wind.forEach((stream) => {
    stream.x += stream.speed * dt;
    if (stream.x - stream.len > width) {
      stream.x = -stream.len;
      stream.y = Math.random() * height;
    }

    ctx.globalAlpha = stream.alpha;
    const gradient = ctx.createLinearGradient(stream.x - stream.len, stream.y, stream.x, stream.y);
    gradient.addColorStop(0, "rgba(255,255,255,0)");
    gradient.addColorStop(1, "rgba(225,245,255,0.95)");
    ctx.strokeStyle = gradient;
    ctx.lineWidth = 1.2 + intensity * 1.4;
    ctx.beginPath();
    ctx.moveTo(stream.x - stream.len, stream.y);
    ctx.lineTo(stream.x, stream.y);
    ctx.stroke();
  });

  lightFlash.style.opacity = "0";
  ctx.globalAlpha = 1;
  requestAnimationFrame(drawFrame);
}

function createNoiseBuffer(context) {
  const length = context.sampleRate * 2;
  const buffer = context.createBuffer(1, length, context.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i += 1) {
    data[i] = Math.random() * 2 - 1;
  }
  return buffer;
}

function ensureAudioContext() {
  if (audioState.context) return;
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  const context = new AudioContextClass();
  const masterGain = context.createGain();
  const soundGain = context.createGain();

  masterGain.gain.value = 0;
  soundGain.gain.value = 0.5;
  soundGain.connect(masterGain);
  masterGain.connect(context.destination);

  audioState.context = context;
  audioState.masterGain = masterGain;
  audioState.soundGain = soundGain;
  audioState.noiseBuffer = createNoiseBuffer(context);
}

function stopAudioGenerators() {
  audioState.generators.forEach((node) => {
    try {
      if (node.stop) node.stop();
    } catch (error) {
      // 忽略已停止节点
    }
    try {
      node.disconnect();
    } catch (error) {
      // 忽略已断开节点
    }
  });
  audioState.generators = [];
}

function buildWindSound() {
  const { context, soundGain, noiseBuffer } = audioState;
  const source = context.createBufferSource();
  const bandpass = context.createBiquadFilter();
  const lowpass = context.createBiquadFilter();
  const lfo = context.createOscillator();
  const lfoGain = context.createGain();

  source.buffer = noiseBuffer;
  source.loop = true;
  bandpass.type = "bandpass";
  bandpass.frequency.value = 420;
  bandpass.Q.value = 0.7;
  lowpass.type = "lowpass";
  lowpass.frequency.value = 1800;
  lfo.frequency.value = 0.16;
  lfoGain.gain.value = 220;

  lfo.connect(lfoGain);
  lfoGain.connect(bandpass.frequency);
  source.connect(bandpass);
  bandpass.connect(lowpass);
  lowpass.connect(soundGain);

  source.start();
  lfo.start();
  audioState.generators.push(source, lfo, bandpass, lowpass, lfoGain);
}

function buildRainSound() {
  const { context, soundGain, noiseBuffer } = audioState;
  const source = context.createBufferSource();
  const highpass = context.createBiquadFilter();
  const lowpass = context.createBiquadFilter();
  const tremolo = context.createOscillator();
  const tremoloGain = context.createGain();

  source.buffer = noiseBuffer;
  source.loop = true;
  highpass.type = "highpass";
  highpass.frequency.value = 1150;
  lowpass.type = "lowpass";
  lowpass.frequency.value = 7000;
  tremolo.frequency.value = 22;
  tremoloGain.gain.value = 180;

  tremolo.connect(tremoloGain);
  tremoloGain.connect(highpass.frequency);
  source.connect(highpass);
  highpass.connect(lowpass);
  lowpass.connect(soundGain);

  source.start();
  tremolo.start();
  audioState.generators.push(source, tremolo, highpass, lowpass, tremoloGain);
}

function buildSnowSound() {
  const { context, soundGain, noiseBuffer } = audioState;
  const source = context.createBufferSource();
  const bandpass = context.createBiquadFilter();
  const gain = context.createGain();

  source.buffer = noiseBuffer;
  source.loop = true;
  bandpass.type = "bandpass";
  bandpass.frequency.value = 320;
  bandpass.Q.value = 0.2;
  gain.gain.value = 0.35;

  source.connect(bandpass);
  bandpass.connect(gain);
  gain.connect(soundGain);

  source.start();
  audioState.generators.push(source, bandpass, gain);
}

function buildCloudSound() {
  const { context, soundGain } = audioState;
  const osc1 = context.createOscillator();
  const osc2 = context.createOscillator();
  const gain = context.createGain();
  const lowpass = context.createBiquadFilter();

  osc1.type = "triangle";
  osc2.type = "sine";
  osc1.frequency.value = 96;
  osc2.frequency.value = 62;
  gain.gain.value = 0.045;
  lowpass.type = "lowpass";
  lowpass.frequency.value = 180;

  osc1.connect(gain);
  osc2.connect(gain);
  gain.connect(lowpass);
  lowpass.connect(soundGain);

  osc1.start();
  osc2.start();
  audioState.generators.push(osc1, osc2, gain, lowpass);
}

function updateAudioGraph() {
  ensureAudioContext();
  stopAudioGenerators();

  const selected = getSelectedEnvironments();
  const volume = Number(controls.volume.value) / 100;
  const intensity = getIntensityScale();
  const layerCount = Math.max(selected.length, 1);
  const targetGain = selected.length ? volume * (0.18 + intensity * 0.65) / Math.sqrt(layerCount) : 0;
  const now = audioState.context.currentTime;

  audioState.soundGain.gain.cancelScheduledValues(now);
  audioState.soundGain.gain.linearRampToValueAtTime(targetGain, now + 0.12);

  if (!selected.length) {
    hudSound.textContent = audioState.isPlaying ? "音效：静音" : "音效：未播放";
    return;
  }

  if (selected.includes("wind")) buildWindSound();
  if (selected.includes("rain")) buildRainSound();
  if (selected.includes("snow")) buildSnowSound();
  if (selected.includes("cloud")) buildCloudSound();

  hudSound.textContent = `音效：${getEnvironmentDescription(selected)}`;
}

async function toggleAudio() {
  ensureAudioContext();

  if (audioState.context.state === "suspended") {
    await audioState.context.resume();
  }

  if (!audioState.isPlaying) {
    audioState.isPlaying = true;
    audioToggle.textContent = "暂停音效";
    audioState.masterGain.gain.linearRampToValueAtTime(1, audioState.context.currentTime + 0.2);
    updateAudioGraph();
    return;
  }

  audioState.isPlaying = false;
  audioToggle.textContent = "播放音效";
  audioState.masterGain.gain.linearRampToValueAtTime(0, audioState.context.currentTime + 0.15);
  stopAudioGenerators();
  updateVisuals();
}

function handleControlsChange(event) {
  if (event.target === controls.weatherIntensity || event.target.classList.contains("environment-toggle")) {
    createEnvironmentParticles();
  }
  updateVisuals();
  if (audioState.isPlaying) {
    updateAudioGraph();
  }
}

function resetAll() {
  Object.entries(defaults).forEach(([key, value]) => {
    controls[key].value = String(value);
  });
  environmentToggles.forEach((toggle) => {
    toggle.checked = false;
  });
  createEnvironmentParticles();
  updateVisuals();
  if (audioState.isPlaying) {
    updateAudioGraph();
  }
}

Object.values(controls).forEach((element) => {
  element.addEventListener("input", handleControlsChange);
});

environmentToggles.forEach((toggle) => {
  toggle.addEventListener("change", handleControlsChange);
});

resetButton.addEventListener("click", resetAll);
audioToggle.addEventListener("click", toggleAudio);
window.addEventListener("resize", resizeCanvas);

resizeCanvas();
if (hasUrlOverrides()) {
  applySettingsFromUrl();
} else {
  // 等图片加载完成后再“基于图片”自动初始化一次
  if (mainImage.complete && mainImage.naturalWidth) {
    autoInitFromImage();
  } else {
    mainImage.addEventListener(
      "load",
      () => {
        autoInitFromImage();
        createEnvironmentParticles();
        updateVisuals();
      },
      { once: true }
    );
  }
}

createEnvironmentParticles();
updateVisuals();
requestAnimationFrame(drawFrame);
