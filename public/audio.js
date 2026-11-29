let ctx = null;
let master = null;
let volume = 0.7;
let muted = false;
let noiseBuffer = null;
let wind = null;
let chirpTimer = null;

function context() {
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!Context) return null;
    if (!ctx) ctx = new Context();
    if (ctx.state === "suspended") ctx.resume();
    if (!master) {
        master = ctx.createGain();
        master.connect(ctx.destination);
    }
    master.gain.value = muted ? 0 : volume;
    return ctx;
}

export function ensureAudio() {
    return context();
}

export function setAudioLevel(nextVolume, nextMuted) {
    volume = Math.min(1, Math.max(0, Number(nextVolume) || 0));
    muted = Boolean(nextMuted);
    if (master && ctx) master.gain.setValueAtTime(muted ? 0 : volume, ctx.currentTime);
}

function noise() {
    const audio = context();
    if (!audio) return null;
    if (!noiseBuffer) {
        const length = Math.floor(audio.sampleRate * 0.4);
        noiseBuffer = audio.createBuffer(1, length, audio.sampleRate);
        const data = noiseBuffer.getChannelData(0);
        let last = 0;
        for (let index = 0; index < length; index += 1) {
            const white = Math.random() * 2 - 1;
            last = last * 0.96 + white * 0.04;
            data[index] = last * 8;
        }
    }
    const source = audio.createBufferSource();
    source.buffer = noiseBuffer;
    return source;
}

function burst(seconds, frequency, q, level, type) {
    const audio = context();
    if (!audio) return;
    const source = noise();
    const filter = audio.createBiquadFilter();
    filter.type = type || "bandpass";
    filter.frequency.value = frequency;
    filter.Q.value = q;
    const gain = audio.createGain();
    const now = audio.currentTime;
    gain.gain.setValueAtTime(level, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + seconds);
    source.connect(filter).connect(gain).connect(master);
    source.start(now);
    source.stop(now + seconds);
}

function beep(frequency, seconds, level, type) {
    const audio = context();
    if (!audio) return;
    const oscillator = audio.createOscillator();
    const gain = audio.createGain();
    oscillator.type = type || "sine";
    oscillator.frequency.value = frequency;
    const now = audio.currentTime;
    gain.gain.setValueAtTime(level, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + seconds);
    oscillator.connect(gain).connect(master);
    oscillator.start(now);
    oscillator.stop(now + seconds);
}

export function playGun(kind) {
    if (kind === "heavy" || kind === "launcher") {
        burst(0.22, 140, 0.7, 0.45, "lowpass");
        beep(90, 0.18, 0.12, "sine");
        return;
    }
    if (kind === "carbine") {
        burst(0.08, 1800, 0.8, 0.28, "bandpass");
        beep(520, 0.05, 0.04, "square");
        return;
    }
    burst(0.11, 900, 0.6, 0.32, "bandpass");
    beep(180, 0.07, 0.06, "triangle");
}

export function playHit() {
    beep(640, 0.07, 0.05, "square");
}

export function playTag() {
    beep(520, 0.1, 0.06, "triangle");
    beep(780, 0.14, 0.04, "sine");
}

export function playFootstep() {
    burst(0.06, 180, 0.8, 0.08, "lowpass");
}

export function playPickup(heavy) {
    beep(heavy ? 220 : 880, 0.12, 0.06, "sine");
    if (!heavy) beep(1180, 0.1, 0.03, "sine");
}

export function playRespawn() {
    beep(320, 0.16, 0.05, "sine");
    beep(640, 0.2, 0.04, "triangle");
}

export function playClick() {
    beep(980, 0.03, 0.03, "square");
}

export function playHurt() {
    beep(140, 0.16, 0.07, "sawtooth");
}

let music = null;

export function startLobbyMusic() {
    const audio = context();
    if (!audio || music) return;
    const gain = audio.createGain();
    gain.gain.value = 0.035;
    gain.connect(master);
    const low = audio.createOscillator();
    const high = audio.createOscillator();
    low.type = "triangle";
    high.type = "sine";
    low.frequency.value = 196;
    high.frequency.value = 247;
    low.connect(gain);
    high.connect(gain);
    low.start();
    high.start();
    music = { low, high };
}

export function stopLobbyMusic() {
    if (!music) return;
    try {
        music.low.stop();
        music.high.stop();
    } catch {
        // already stopped
    }
    music = null;
}

export function startAmbient(quiet) {
    const audio = context();
    if (!audio || wind) return;
    const source = noise();
    source.loop = true;
    const filter = audio.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = quiet ? 280 : 420;
    const gain = audio.createGain();
    gain.gain.value = quiet ? 0.015 : 0.03;
    source.connect(filter).connect(gain).connect(master);
    source.start();
    wind = source;
    if (quiet) return;
    const chirp = () => {
        if (!ctx || muted) {
            chirpTimer = setTimeout(chirp, 6000);
            return;
        }
        beep(1400 + Math.random() * 600, 0.12, 0.012, "sine");
        chirpTimer = setTimeout(chirp, 5000 + Math.random() * 7000);
    };
    chirpTimer = setTimeout(chirp, 2500);
}

export function stopAmbient() {
    if (wind) {
        try {
            wind.stop();
        } catch {
            // already stopped
        }
        wind = null;
    }
    if (chirpTimer) {
        clearTimeout(chirpTimer);
        chirpTimer = null;
    }
}
