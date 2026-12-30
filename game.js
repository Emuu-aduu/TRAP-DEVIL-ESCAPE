/* ============================================================================
   TRAP DEVIL — IMPOSSIBLE ESCAPE
   EXTREME GAME ENGINE v1.0
   ----------------------------------------------------------------------------
   A self-contained Canvas 2D platform game engine.

   Architecture:
     - Fixed-step simulation (60 Hz)
     - Data-driven, hand-authored 25-level campaign
     - Deterministic level reset (death always returns to level start)
     - Responsive canvas rendering with camera + parallax
     - Procedural human character animation (no external sprites/assets)
     - Moving platforms, crumble floors, lasers, saws, crushers,
       pendulums, drones and falling blocks
     - Keyboard + pointer/touch controls
     - Synthesized Web Audio effects (no external audio files)

   Dependencies: None. Works locally/offline in a modern browser.
   ============================================================================ */

(() => {
    'use strict';

    /* ------------------------------------------------------------------------
       01. DOM + ENGINE CONSTANTS
       ------------------------------------------------------------------------ */

    const $ = (id) => document.getElementById(id);
    const first = (...ids) => ids.map($).find(Boolean) || null;

    const canvas = first('game-canvas', 'gameCanvas');
    if (!canvas || typeof canvas.getContext !== 'function') {
        console.error('[TRAP DEVIL] Required canvas #game-canvas was not found.');
        return;
    }

    const ctx = canvas.getContext('2d', {
        alpha: false,
        desynchronized: true
    });

    if (!ctx) {
        console.error('[TRAP DEVIL] Canvas 2D context is unavailable.');
        return;
    }

    const UI = {
        overlay: first('screen-overlay', 'screenOverlay'),
        overlayKicker: first('overlay-kicker'),
        overlayTitle: first('overlay-title', 'overlayTitle'),
        overlayMessage: first('overlay-message', 'overlayCopy'),
        overlayHint: first('overlay-hint', 'overlayHint'),
        primary: first('primary-action', 'startButton'),
        secondary: first('secondary-action'),
        sound: first('sound-btn'),
        soundIcon: first('sound-icon'),
        pause: first('pause-btn'),
        restart: first('restart-btn'),
        currentLevel: first('level-current', 'levelValue'),
        totalLevels: first('level-total'),
        levelName: first('level-name'),
        deaths: first('death-count', 'deathsValue'),
        progress: first('progress-fill'),
        progressTrack: first('progress-track'),
        status: first('status-text'),
        notification: first('game-notification', 'gameToast'),
        touchLeft: first('touch-left', 'leftButton'),
        touchRight: first('touch-right', 'rightButton'),
        touchJump: first('touch-jump', 'jumpButton')
    };

    const VIEW = { width: 1280, height: 720 };
    const FIXED_STEP = 1 / 60;
    const MAX_FRAME_DELTA = 0.05;
    const PLAYER = { width: 38, height: 68 };

    const PHYSICS = {
        maxSpeed: 365,
        groundAcceleration: 2450,
        airAcceleration: 1550,
        groundFriction: 2350,
        airFriction: 500,
        gravity: 1900,
        terminalVelocity: 1250,
        jumpVelocity: 790,
        doubleJumpVelocity: 735
    };

    canvas.width = VIEW.width;
    canvas.height = VIEW.height;

    /* ------------------------------------------------------------------------
       02. SMALL UTILITIES
       ------------------------------------------------------------------------ */

    const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
    const lerp = (a, b, t) => a + (b - a) * t;

    const smooth = (a, b, t) => {
        const n = clamp((t - a) / (b - a), 0, 1);
        return n * n * (3 - 2 * n);
    };

    const mod = (n, m) => ((n % m) + m) % m;
    const randRange = (rng, min, max) => min + rng() * (max - min);

    function seededRandom(seed) {
        let value = seed >>> 0;

        return () => {
            value += 0x6D2B79F5;

            let t = value;

            t = Math.imul(t ^ (t >>> 15), t | 1);
            t ^= t + Math.imul(t ^ (t >>> 7), t | 61);

            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
    }

    function rectsOverlap(a, b) {
        return a.x < b.x + b.w &&
            a.x + a.w > b.x &&
            a.y < b.y + b.h &&
            a.y + a.h > b.y;
    }

    function circleRectOverlap(cx, cy, radius, rect) {
        const nx = clamp(cx, rect.x, rect.x + rect.w);
        const ny = clamp(cy, rect.y, rect.y + rect.h);

        const dx = cx - nx;
        const dy = cy - ny;

        return dx * dx + dy * dy <= radius * radius;
    }

    function roundedRect(context, x, y, width, height, radius) {
        const r = Math.min(radius, width / 2, height / 2);

        context.beginPath();
        context.moveTo(x + r, y);
        context.lineTo(x + width - r, y);
        context.quadraticCurveTo(x + width, y, x + width, y + r);
        context.lineTo(x + width, y + height - r);
        context.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
        context.lineTo(x + r, y + height);
        context.quadraticCurveTo(x, y + height, x, y + height - r);
        context.lineTo(x, y + r);
        context.quadraticCurveTo(x, y, x + r, y);
        context.closePath();
    }

    function setText(element, value) {
        if (element) element.textContent = String(value);
    }

    /* ------------------------------------------------------------------------
       03. LEVEL AUTHORING HELPERS
       ------------------------------------------------------------------------ */

    const P = (x, y, w, kind = 'solid', options = {}) => ({
        x, y, w, h: 27, kind, ...options
    });

    const S = (x, y, w, h = 25) => ({ x, y, w, h });

    const H = (type, x, y, options = {}) => ({
        type, x, y, ...options
    });

    const T = (name, colors, worldWidth, platforms, spikes = [], hazards = [], options = {}) => ({
        name,
        colors,
        worldWidth,
        platforms,
        spikes,
        hazards,
        goalX: options.goalX ?? worldWidth - 145,
        spawnX: options.spawnX ?? 78,
        atmosphere: options.atmosphere ?? 'industrial',
        difficulty: options.difficulty ?? 1,
        accentLabel: options.accentLabel ?? 'SECTOR',
        ...options
    });

    /* ------------------------------------------------------------------------
       04. CAMPAIGN — 25 INDIVIDUALLY AUTHORED LEVELS
       Easy opening -> steady learning curve -> medium/hard finale.
       No level is a palette-only copy: layouts + mechanics vary.
       ------------------------------------------------------------------------ */

    const LEVELS = [

        // 01 — Tutorial: broad floors, gentle gaps, one slow saw.
        T('NEON FACTORY',
            ['#06101f', '#10102b', '#25eaff', '#a34dff', '#142b4a'],
            3100,
            [
                P(0, 620, 560),
                P(640, 620, 450),
                P(1160, 620, 480),
                P(1710, 570, 460),
                P(2240, 620, 410),
                P(2720, 620, 480)
            ],
            [
                S(790, 596, 78),
                S(1290, 596, 80),
                S(1850, 546, 70),
                S(2320, 596, 76)
            ],
            [
                H('saw', 1510, 535, {
                    axis: 'y',
                    range: 55,
                    speed: 0.7,
                    radius: 22,
                    phase: 0.4
                })
            ],
            {
                difficulty: 1,
                atmosphere: 'factory'
            }
        ),

        // 02 — Raised ledges and a gentle moving platform.
        T('LASER CORRIDOR',
            ['#090a20', '#171033', '#35eaff', '#fc4bdc', '#25315a'],
            3260,
            [
                P(0, 620, 420),
                P(500, 575, 390),
                P(965, 620, 410),
                P(1450, 555, 410),
                P(1940, 620, 410),
                P(2420, 580, 330),
                P(2820, 620, 440)
            ],
            [
                S(600, 551, 70),
                S(1080, 596, 75),
                S(1580, 531, 70),
                S(2080, 596, 75)
            ],
            [
                H('laser', 1290, 410, {
                    orientation: 'v',
                    length: 150,
                    period: 3.4,
                    on: 1.35,
                    phase: 0.2
                }),
                H('saw', 2240, 510, {
                    axis: 'x',
                    range: 65,
                    speed: 0.65,
                    radius: 20
                })
            ],
            {
                difficulty: 1.2,
                atmosphere: 'laser'
            }
        ),

        // 03 — First moving platforms, low pressure.
        T('BROKEN BRIDGES',
            ['#07151e', '#102c3b', '#38f5e5', '#7b70ff', '#17374c'],
            3380,
            [
                P(0, 620, 420),
                P(500, 570, 250, 'moving', {
                    axis: 'y',
                    range: 48,
                    speed: 0.8,
                    phase: 0.2
                }),
                P(850, 620, 400),
                P(1330, 545, 260, 'moving', {
                    axis: 'x',
                    range: 55,
                    speed: 0.7,
                    phase: 1.3
                }),
                P(1690, 620, 400),
                P(2160, 570, 280),
                P(2520, 620, 860)
            ],
            [
                S(950, 596, 82),
                S(1790, 596, 80),
                S(2260, 546, 65)
            ],
            [
                H('orb', 1980, 475, {
                    axis: 'y',
                    range: 75,
                    speed: 0.75,
                    radius: 20
                })
            ],
            {
                difficulty: 1.35,
                atmosphere: 'bridge'
            }
        ),

        // 04 — Crumbling floors introduce timing.
        T('COLLAPSING DECK',
            ['#160d1e', '#24112d', '#ff56d8', '#7e62ff', '#362047'],
            3300,
            [
                P(0, 620, 420),
                P(485, 620, 250, 'crumble', { delay: 0.85 }),
                P(790, 575, 300),
                P(1140, 620, 260, 'crumble', { delay: 0.72 }),
                P(1450, 570, 300),
                P(1800, 620, 300, 'crumble', { delay: 0.72 }),
                P(2150, 570, 300),
                P(2500, 620, 800)
            ],
            [
                S(870, 551, 70),
                S(1530, 546, 80),
                S(2240, 546, 80)
            ],
            [
                H('saw', 1260, 485, {
                    axis: 'y',
                    range: 65,
                    speed: 0.9,
                    radius: 21
                }),
                H('laser', 2380, 395, {
                    orientation: 'h',
                    length: 175,
                    period: 3.2,
                    on: 1.2,
                    phase: 0.9
                })
            ],
            {
                difficulty: 1.5,
                atmosphere: 'collapse'
            }
        ),

        // 05 — Timed horizontal lasers and a wider bridge.
        T('ELECTRIC CHAMBER',
            ['#061220', '#0b203b', '#41eaff', '#4e88ff', '#142d53'],
            3480,
            [
                P(0, 620, 450),
                P(535, 620, 330),
                P(940, 555, 320),
                P(1330, 620, 390),
                P(1790, 550, 300),
                P(2150, 620, 360),
                P(2580, 565, 300),
                P(2940, 620, 540)
            ],
            [
                S(625, 596, 82),
                S(1430, 596, 80),
                S(2240, 596, 78),
                S(2670, 541, 75)
            ],
            [
                H('laser', 830, 455, {
                    orientation: 'h',
                    length: 175,
                    period: 2.8,
                    on: 1.0,
                    phase: 0.1
                }),
                H('laser', 1885, 425, {
                    orientation: 'v',
                    length: 135,
                    period: 3.1,
                    on: 1.3,
                    phase: 1.1
                }),
                H('drone', 2425, 475, {
                    axis: 'x',
                    range: 90,
                    speed: 0.65,
                    radius: 18
                })
            ],
            {
                difficulty: 1.7,
                atmosphere: 'electric'
            }
        ),

        // 06 — Conveyor floors and split routes.
        T('TURBO ASSEMBLY',
            ['#12121a', '#25202a', '#f6d45a', '#ff8b42', '#413747'],
            3500,
            [
                P(0, 620, 470),
                P(555, 620, 360, 'conveyor', { beltSpeed: 115 }),
                P(980, 565, 260),
                P(1300, 620, 420, 'conveyor', { beltSpeed: -130 }),
                P(1780, 560, 280),
                P(2120, 620, 390, 'conveyor', { beltSpeed: 145 }),
                P(2570, 570, 330),
                P(2960, 620, 540)
            ],
            [
                S(1080, 541, 72),
                S(1880, 536, 75),
                S(2700, 546, 78)
            ],
            [
                H('saw', 850, 500, {
                    axis: 'x',
                    range: 80,
                    speed: 0.85,
                    radius: 22
                }),
                H('crusher', 1970, 300, {
                    width: 74,
                    height: 90,
                    travel: 155,
                    speed: 0.75,
                    phase: 0.4
                })
            ],
            {
                difficulty: 1.85,
                atmosphere: 'assembly'
            }
        ),

        // 07 — Slow pendulum and narrow safe landings.
        T('CHAIN REACTION',
            ['#0b0e20', '#191b3a', '#5beaff', '#ae68ff', '#29274e'],
            3500,
            [
                P(0, 620, 430),
                P(510, 570, 270),
                P(850, 620, 300),
                P(1220, 555, 270),
                P(1560, 620, 330),
                P(1960, 565, 270),
                P(2300, 620, 350),
                P(2720, 570, 300),
                P(3080, 620, 420)
            ],
            [
                S(910, 596, 72),
                S(1640, 596, 82),
                S(2380, 596, 82)
            ],
            [
                H('pendulum', 690, 245, {
                    length: 220,
                    amplitude: 0.62,
                    speed: 0.9,
                    radius: 23,
                    phase: 0.3
                }),
                H('pendulum', 1810, 220, {
                    length: 235,
                    amplitude: 0.55,
                    speed: 0.8,
                    radius: 23,
                    phase: 2.1
                }),
                H('saw', 2870, 475, {
                    axis: 'y',
                    range: 65,
                    speed: 1.0,
                    radius: 20
                })
            ],
            {
                difficulty: 2,
                atmosphere: 'chains'
            }
        ),

        // 08 — Disappearing platforms and one moving bridge.
        T('VANISHING STEPS',
            ['#07131b', '#102b35', '#4af0db', '#42a7ff', '#193c49'],
            3560,
            [
                P(0, 620, 430),
                P(510, 585, 230, 'vanish', { delay: 0.62, respawn: 2.0 }),
                P(810, 545, 230, 'vanish', { delay: 0.62, respawn: 2.0 }),
                P(1110, 620, 340),
                P(1520, 565, 250, 'moving', {
                    axis: 'x',
                    range: 75,
                    speed: 0.85,
                    phase: 2
                }),
                P(1880, 620, 360),
                P(2300, 570, 230, 'vanish', { delay: 0.6, respawn: 2.1 }),
                P(2600, 620, 960)
            ],
            [
                S(1190, 596, 80),
                S(1980, 596, 78),
                S(2740, 596, 95)
            ],
            [
                H('laser', 930, 365, {
                    orientation: 'v',
                    length: 160,
                    period: 2.7,
                    on: 1.05,
                    phase: 0.8
                }),
                H('drone', 2120, 450, {
                    axis: 'y',
                    range: 80,
                    speed: 0.85,
                    radius: 19
                })
            ],
            {
                difficulty: 2.15,
                atmosphere: 'vanish'
            }
        ),

        // 09 — Crusher timing section.
        T('GIANT MACHINERY',
            ['#14101b', '#29202d', '#ffca62', '#ff4e9d', '#3a303d'],
            3650,
            [
                P(0, 620, 500),
                P(580, 620, 350),
                P(1000, 570, 300),
                P(1370, 620, 380),
                P(1820, 560, 310),
                P(2200, 620, 360),
                P(2630, 560, 310),
                P(3000, 620, 650)
            ],
            [
                S(680, 596, 85),
                S(1450, 596, 80),
                S(2290, 596, 85),
                S(2710, 536, 70)
            ],
            [
                H('crusher', 915, 280, {
                    width: 95,
                    height: 110,
                    travel: 165,
                    speed: 1.0,
                    phase: 0.1
                }),
                H('crusher', 1700, 250, {
                    width: 100,
                    height: 120,
                    travel: 185,
                    speed: 0.92,
                    phase: 1.6
                }),
                H('crusher', 2500, 275, {
                    width: 95,
                    height: 110,
                    travel: 150,
                    speed: 1.05,
                    phase: 2.7
                }),
                H('saw', 2050, 470, {
                    axis: 'x',
                    range: 70,
                    speed: 1.1,
                    radius: 21
                })
            ],
            {
                difficulty: 2.35,
                atmosphere: 'machinery'
            }
        ),

        // 10 — Fake floor: translucent until approached, then collapses.
        T('FALSE SECURITY',
            ['#10101e', '#25102c', '#ff62d5', '#8d55ff', '#352043'],
            3680,
            [
                P(0, 620, 420),
                P(500, 620, 290, 'fake', { delay: 0.55 }),
                P(850, 570, 280),
                P(1190, 620, 300, 'fake', { delay: 0.52 }),
                P(1550, 555, 270),
                P(1890, 620, 330, 'fake', { delay: 0.5 }),
                P(2280, 565, 300),
                P(2650, 620, 1030)
            ],
            [
                S(925, 546, 80),
                S(1640, 531, 80),
                S(2360, 541, 85)
            ],
            [
                H('saw', 1380, 475, {
                    axis: 'y',
                    range: 85,
                    speed: 1.0,
                    radius: 22
                }),
                H('laser', 2080, 390, {
                    orientation: 'h',
                    length: 190,
                    period: 2.6,
                    on: 1.0,
                    phase: 0.5
                }),
                H('drone', 2820, 450, {
                    axis: 'x',
                    range: 100,
                    speed: 0.9,
                    radius: 20
                })
            ],
            {
                difficulty: 2.5,
                atmosphere: 'deception'
            }
        ),

        // 11 — Dark tunnel with lighted safe ledges.
        T('SHADOW WORLD',
            ['#03060d', '#11182a', '#81efff', '#786aff', '#18243b'],
            3780,
            [
                P(0, 620, 380),
                P(470, 570, 260),
                P(790, 620, 330),
                P(1190, 535, 250),
                P(1500, 620, 360),
                P(1930, 565, 260),
                P(2260, 620, 360),
                P(2690, 555, 250),
                P(3000, 620, 780)
            ],
            [
                S(850, 596, 70),
                S(1570, 596, 85),
                S(2330, 596, 80),
                S(2780, 531, 75)
            ],
            [
                H('drone', 650, 440, {
                    axis: 'y',
                    range: 90,
                    speed: 0.9,
                    radius: 19
                }),
                H('pendulum', 1770, 195, {
                    length: 250,
                    amplitude: 0.72,
                    speed: 1.0,
                    radius: 23,
                    phase: 1.1
                }),
                H('laser', 2500, 390, {
                    orientation: 'v',
                    length: 170,
                    period: 2.9,
                    on: 1.0,
                    phase: 1.4
                })
            ],
            {
                difficulty: 2.65,
                atmosphere: 'shadow'
            }
        ),

        // 12 — Falling blocks are telegraphed before dropping.
        T('FALLING MONOLITHS',
            ['#11101a', '#27243b', '#6ceaff', '#ff8bca', '#34304b'],
            3820,
            [
                P(0, 620, 470),
                P(560, 570, 300),
                P(920, 620, 300),
                P(1290, 560, 300),
                P(1660, 620, 310),
                P(2040, 560, 300),
                P(2410, 620, 350),
                P(2830, 570, 300),
                P(3190, 620, 630)
            ],
            [
                S(1000, 596, 80),
                S(1750, 596, 80),
                S(2500, 596, 78),
                S(2910, 546, 70)
            ],
            [
                H('falling', 690, 110, {
                    width: 72,
                    height: 90,
                    triggerRange: 170,
                    speed: 1750,
                    resetDelay: 1.6
                }),
                H('falling', 1430, 100, {
                    width: 78,
                    height: 95,
                    triggerRange: 185,
                    speed: 1880,
                    resetDelay: 1.7
                }),
                H('falling', 2180, 90, {
                    width: 80,
                    height: 100,
                    triggerRange: 180,
                    speed: 1950,
                    resetDelay: 1.7
                }),
                H('crusher', 3000, 260, {
                    width: 90,
                    height: 100,
                    travel: 170,
                    speed: 0.9,
                    phase: 1.8
                })
            ],
            {
                difficulty: 2.8,
                atmosphere: 'monolith'
            }
        ),

        // 13 — Vertical laser gates and careful jumps.
        T('LASER MAZE',
            ['#07101c', '#13223e', '#52f4ff', '#a75bff', '#203354'],
            3880,
            [
                P(0, 620, 430),
                P(510, 570, 250),
                P(830, 620, 330),
                P(1230, 550, 270),
                P(1570, 620, 330),
                P(1970, 560, 260),
                P(2300, 620, 350),
                P(2720, 555, 270),
                P(3050, 620, 830)
            ],
            [
                S(900, 596, 80),
                S(1640, 596, 80),
                S(2380, 596, 80),
                S(2800, 531, 75)
            ],
            [
                H('laser', 680, 365, {
                    orientation: 'v',
                    length: 180,
                    period: 2.5,
                    on: 1.05,
                    phase: 0
                }),
                H('laser', 1450, 350, {
                    orientation: 'v',
                    length: 190,
                    period: 2.8,
                    on: 1.1,
                    phase: 0.9
                }),
                H('laser', 2150, 365, {
                    orientation: 'h',
                    length: 190,
                    period: 2.6,
                    on: 1.0,
                    phase: 1.7
                }),
                H('laser', 2910, 355, {
                    orientation: 'v',
                    length: 175,
                    period: 2.7,
                    on: 1.0,
                    phase: 0.3
                })
            ],
            {
                difficulty: 3,
                atmosphere: 'laser-maze'
            }
        ),

        // 14 — Orbiting drones and moving platforms.
        T('HUNTER DRONES',
            ['#071720', '#122c38', '#43ffe0', '#53a9ff', '#1e414d'],
            3920,
            [
                P(0, 620, 430),
                P(510, 575, 260, 'moving', {
                    axis: 'y',
                    range: 65,
                    speed: 1.0,
                    phase: 0.4
                }),
                P(850, 620, 320),
                P(1240, 550, 270, 'moving', {
                    axis: 'x',
                    range: 80,
                    speed: 0.8,
                    phase: 1.4
                }),
                P(1600, 620, 330),
                P(2000, 560, 270, 'moving', {
                    axis: 'y',
                    range: 60,
                    speed: 1.0,
                    phase: 2.2
                }),
                P(2360, 620, 360),
                P(2800, 565, 270),
                P(3130, 620, 790)
            ],
            [
                S(930, 596, 80),
                S(1680, 596, 80),
                S(2440, 596, 85),
                S(2870, 541, 70)
            ],
            [
                H('drone', 710, 410, {
                    axis: 'x',
                    range: 115,
                    speed: 1.0,
                    radius: 22
                }),
                H('drone', 1500, 420, {
                    axis: 'y',
                    range: 90,
                    speed: 1.2,
                    radius: 20
                }),
                H('drone', 2180, 405, {
                    axis: 'x',
                    range: 110,
                    speed: 1.05,
                    radius: 22
                }),
                H('saw', 3000, 465, {
                    axis: 'y',
                    range: 75,
                    speed: 1.15,
                    radius: 22
                })
            ],
            {
                difficulty: 3.15,
                atmosphere: 'drones'
            }
        ),

        // 15 — Bounce pads mixed with short crumble sections.
        T('KINETIC LAB',
            ['#10101d', '#252044', '#ff73e3', '#61d9ff', '#332c55'],
            4000,
            [
                P(0, 620, 430),
                P(510, 620, 250, 'spring'),
                P(820, 500, 270),
                P(1150, 620, 300, 'crumble', { delay: 0.58 }),
                P(1520, 550, 260, 'spring'),
                P(1850, 480, 300),
                P(2210, 620, 350, 'crumble', { delay: 0.55 }),
                P(2630, 540, 300),
                P(2990, 620, 910)
            ],
            [
                S(900, 476, 75),
                S(1930, 456, 80),
                S(2720, 516, 78)
            ],
            [
                H('saw', 1370, 455, {
                    axis: 'x',
                    range: 80,
                    speed: 1.15,
                    radius: 21
                }),
                H('pendulum', 2450, 180, {
                    length: 235,
                    amplitude: 0.68,
                    speed: 1.0,
                    radius: 22,
                    phase: 0.8
                }),
                H('laser', 3190, 385, {
                    orientation: 'h',
                    length: 175,
                    period: 2.6,
                    on: 0.95,
                    phase: 1.1
                })
            ],
            {
                difficulty: 3.3,
                atmosphere: 'kinetic'
            }
        ),

        // 16 — Alternating moving ledges with sweeping saws.
        T('ROTATING HAZARDS',
            ['#0a0b19', '#201637', '#65e9ff', '#e04cff', '#30234d'],
            4050,
            [
                P(0, 620, 420),
                P(500, 565, 260, 'moving', { axis: 'x', range: 68, speed: 1.0, phase: 0.4 }),
                P(840, 620, 320),
                P(1230, 550, 255, 'moving', { axis: 'y', range: 55, speed: 1.2, phase: 1.8 }),
                P(1560, 620, 330),
                P(1960, 560, 260, 'moving', { axis: 'x', range: 72, speed: 1.0, phase: 2.5 }),
                P(2300, 620, 340),
                P(2710, 560, 270),
                P(3040, 620, 1010)
            ],
            [
                S(920, 596, 78),
                S(1640, 596, 80),
                S(2380, 596, 80),
                S(2800, 536, 75)
            ],
            [
                H('saw', 690, 465, {
                    axis: 'y',
                    range: 95,
                    speed: 1.4,
                    radius: 24
                }),
                H('saw', 1800, 430, {
                    axis: 'x',
                    range: 105,
                    speed: 1.3,
                    radius: 23
                }),
                H('saw', 2930, 450, {
                    axis: 'y',
                    range: 90,
                    speed: 1.5,
                    radius: 23
                })
            ],
            {
                difficulty: 3.5,
                atmosphere: 'rotating'
            }
        ),

        // 17 — Falling blocks, crumble floors and low ceilings.
        T('CRUSHER GALLERY',
            ['#160d12', '#2a171f', '#ff9a56', '#ff4d85', '#47232e'],
            4100,
            [
                P(0, 620, 440),
                P(520, 585, 260),
                P(850, 620, 320, 'crumble', { delay: 0.55 }),
                P(1240, 565, 270),
                P(1580, 620, 330, 'crumble', { delay: 0.5 }),
                P(1980, 560, 280),
                P(2330, 620, 340, 'crumble', { delay: 0.52 }),
                P(2740, 565, 270),
                P(3070, 620, 1030)
            ],
            [
                S(940, 596, 78),
                S(1670, 596, 80),
                S(2420, 596, 80),
                S(2820, 541, 75)
            ],
            [
                H('falling', 700, 90, {
                    width: 88,
                    height: 105,
                    triggerRange: 195,
                    speed: 1900,
                    resetDelay: 1.6
                }),
                H('crusher', 1430, 245, {
                    width: 100,
                    height: 120,
                    travel: 190,
                    speed: 1.15,
                    phase: 0.5
                }),
                H('falling', 2160, 95, {
                    width: 90,
                    height: 110,
                    triggerRange: 195,
                    speed: 2050,
                    resetDelay: 1.7
                }),
                H('crusher', 2920, 220, {
                    width: 105,
                    height: 125,
                    travel: 205,
                    speed: 1.1,
                    phase: 1.8
                })
            ],
            {
                difficulty: 3.7,
                atmosphere: 'crusher'
            }
        ),

        // 18 — Staggered laser timing.
        T('PHOTON VAULT',
            ['#080b1b', '#151c3b', '#49eaff', '#d15cff', '#252f5c'],
            4160,
            [
                P(0, 620, 420),
                P(500, 560, 270),
                P(840, 620, 320),
                P(1230, 555, 260),
                P(1560, 620, 330),
                P(1960, 555, 260),
                P(2290, 620, 360),
                P(2720, 560, 260),
                P(3040, 620, 1120)
            ],
            [
                S(920, 596, 78),
                S(1640, 596, 82),
                S(2370, 596, 85),
                S(2800, 536, 75)
            ],
            [
                H('laser', 650, 345, {
                    orientation: 'v',
                    length: 205,
                    period: 2.5,
                    on: 1.15,
                    phase: 0.4
                }),
                H('laser', 1390, 350, {
                    orientation: 'h',
                    length: 185,
                    period: 2.35,
                    on: 0.95,
                    phase: 1.25
                }),
                H('laser', 2110, 335, {
                    orientation: 'v',
                    length: 205,
                    period: 2.55,
                    on: 1.05,
                    phase: 0.1
                }),
                H('laser', 2860, 345, {
                    orientation: 'h',
                    length: 180,
                    period: 2.4,
                    on: 1.0,
                    phase: 1.65
                }),
                H('saw', 3250, 470, {
                    axis: 'x',
                    range: 70,
                    speed: 1.25,
                    radius: 21
                })
            ],
            {
                difficulty: 3.9,
                atmosphere: 'photon'
            }
        ),

        // 19 — Pendulum timing in multiple chambers.
        T('SWING OF DOOM',
            ['#0c0b1c', '#211633', '#72eaff', '#ff5ac8', '#362447'],
            4200,
            [
                P(0, 620, 450),
                P(535, 570, 270),
                P(875, 620, 310),
                P(1250, 555, 270),
                P(1590, 620, 340),
                P(1990, 560, 270),
                P(2330, 620, 340),
                P(2740, 560, 270),
                P(3070, 620, 1130)
            ],
            [
                S(950, 596, 78),
                S(1670, 596, 85),
                S(2410, 596, 80),
                S(2820, 536, 75)
            ],
            [
                H('pendulum', 720, 185, {
                    length: 250,
                    amplitude: 0.78,
                    speed: 1.25,
                    radius: 24,
                    phase: 0.2
                }),
                H('pendulum', 1510, 190, {
                    length: 255,
                    amplitude: 0.75,
                    speed: 1.15,
                    radius: 24,
                    phase: 2.0
                }),
                H('pendulum', 2250, 180, {
                    length: 250,
                    amplitude: 0.78,
                    speed: 1.3,
                    radius: 24,
                    phase: 1.1
                }),
                H('pendulum', 3000, 175, {
                    length: 260,
                    amplitude: 0.72,
                    speed: 1.2,
                    radius: 23,
                    phase: 2.7
                })
            ],
            {
                difficulty: 4.1,
                atmosphere: 'pendulum'
            }
        ),

        // 20 — Elevator platforms and vertical route changes.
        T('ELEVATOR SHAFT',
            ['#08101a', '#132a3b', '#4fe7ff', '#9a6cff', '#1c3549'],
            4280,
            [
                P(0, 620, 430),
                P(510, 570, 240, 'moving', { axis: 'y', range: 95, speed: 0.75, phase: 0.2 }),
                P(830, 485, 240),
                P(1140, 570, 260, 'moving', { axis: 'y', range: 100, speed: 0.8, phase: 2.2 }),
                P(1490, 620, 330),
                P(1890, 535, 270, 'moving', { axis: 'y', range: 95, speed: 0.9, phase: 1.1 }),
                P(2240, 620, 330),
                P(2640, 525, 270, 'moving', { axis: 'y', range: 90, speed: 0.8, phase: 2.9 }),
                P(2990, 620, 1290)
            ],
            [
                S(900, 461, 78),
                S(1570, 596, 80),
                S(2320, 596, 78),
                S(3070, 596, 80)
            ],
            [
                H('crusher', 1030, 180, {
                    width: 90,
                    height: 105,
                    travel: 190,
                    speed: 0.9,
                    phase: 0.5
                }),
                H('drone', 1770, 410, {
                    axis: 'x',
                    range: 100,
                    speed: 1.2,
                    radius: 22
                }),
                H('crusher', 2810, 175, {
                    width: 95,
                    height: 110,
                    travel: 205,
                    speed: 0.95,
                    phase: 1.7
                })
            ],
            {
                difficulty: 4.25,
                atmosphere: 'elevator'
            }
        ),

        // 21 — Mixed mechanics, no long safe corridor.
        T('DOUBLE TRAP ZONE',
            ['#10091a', '#28112b', '#fa5ad4', '#5f8cff', '#3a2042'],
            4320,
            [
                P(0, 620, 400),
                P(480, 575, 240, 'vanish', { delay: 0.55, respawn: 2.0 }),
                P(790, 620, 300),
                P(1160, 560, 245, 'moving', { axis: 'x', range: 55, speed: 1.1, phase: 1 }),
                P(1490, 620, 320, 'crumble', { delay: 0.48 }),
                P(1870, 560, 260),
                P(2200, 620, 330, 'vanish', { delay: 0.5, respawn: 2.0 }),
                P(2600, 555, 260),
                P(2930, 620, 1390)
            ],
            [
                S(870, 596, 78),
                S(1570, 596, 85),
                S(2290, 596, 82),
                S(2680, 531, 75)
            ],
            [
                H('laser', 670, 365, {
                    orientation: 'v',
                    length: 180,
                    period: 2.4,
                    on: 1.0,
                    phase: 0.2
                }),
                H('saw', 1370, 455, {
                    axis: 'y',
                    range: 85,
                    speed: 1.35,
                    radius: 23
                }),
                H('crusher', 2020, 210, {
                    width: 105,
                    height: 120,
                    travel: 190,
                    speed: 1.05,
                    phase: 0.9
                }),
                H('drone', 2810, 440, {
                    axis: 'x',
                    range: 100,
                    speed: 1.25,
                    radius: 21
                }),
                H('laser', 3260, 390, {
                    orientation: 'h',
                    length: 190,
                    period: 2.5,
                    on: 1.0,
                    phase: 1.4
                })
            ],
            {
                difficulty: 4.4,
                atmosphere: 'double-trap'
            }
        ),

        // 22 — Tight industrial corridor with alternating crush/fall traps.
        T('DEADLY FOUNDRY',
            ['#160d0b', '#2b1b17', '#ffb15c', '#ff5578', '#493028'],
            4400,
            [
                P(0, 620, 430),
                P(510, 575, 245),
                P(820, 620, 290, 'crumble', { delay: 0.48 }),
                P(1170, 560, 245),
                P(1480, 620, 300, 'crumble', { delay: 0.46 }),
                P(1840, 560, 250),
                P(2160, 620, 320, 'crumble', { delay: 0.45 }),
                P(2540, 560, 250),
                P(2860, 620, 1540)
            ],
            [
                S(900, 596, 78),
                S(1550, 596, 80),
                S(2240, 596, 82),
                S(2620, 536, 75)
            ],
            [
                H('falling', 680, 75, {
                    width: 88,
                    height: 110,
                    triggerRange: 175,
                    speed: 2050,
                    resetDelay: 1.6
                }),
                H('crusher', 1320, 190, {
                    width: 102,
                    height: 125,
                    travel: 200,
                    speed: 1.2,
                    phase: 0.7
                }),
                H('falling', 1990, 75, {
                    width: 92,
                    height: 110,
                    triggerRange: 180,
                    speed: 2150,
                    resetDelay: 1.6
                }),
                H('crusher', 2730, 190, {
                    width: 105,
                    height: 125,
                    travel: 205,
                    speed: 1.2,
                    phase: 2.0
                }),
                H('saw', 3340, 475, {
                    axis: 'x',
                    range: 105,
                    speed: 1.4,
                    radius: 24
                })
            ],
            {
                difficulty: 4.55,
                atmosphere: 'foundry'
            }
        ),

        // 23 — Precision route: narrow ledges and layered hazards.
        T('IMPOSSIBLE LABYRINTH',
            ['#070b1e', '#171b3b', '#5eeeff', '#bb5dff', '#27315b'],
            4480,
            [
                P(0, 620, 390),
                P(465, 555, 225),
                P(760, 620, 270),
                P(1100, 535, 230),
                P(1400, 620, 280),
                P(1745, 550, 230),
                P(2040, 620, 280),
                P(2385, 540, 235),
                P(2690, 620, 300),
                P(3050, 550, 245),
                P(3360, 620, 1120)
            ],
            [
                S(830, 596, 75),
                S(1470, 596, 78),
                S(2110, 596, 78),
                S(2760, 596, 82),
                S(3120, 526, 70)
            ],
            [
                H('pendulum', 630, 170, {
                    length: 220,
                    amplitude: 0.72,
                    speed: 1.35,
                    radius: 23,
                    phase: 0.2
                }),
                H('laser', 1260, 340, {
                    orientation: 'v',
                    length: 190,
                    period: 2.3,
                    on: 0.95,
                    phase: 0.8
                }),
                H('saw', 1900, 450, {
                    axis: 'y',
                    range: 95,
                    speed: 1.45,
                    radius: 23
                }),
                H('drone', 2550, 420, {
                    axis: 'x',
                    range: 100,
                    speed: 1.35,
                    radius: 22
                }),
                H('laser', 3240, 360, {
                    orientation: 'h',
                    length: 185,
                    period: 2.25,
                    on: 0.9,
                    phase: 1.3
                }),
                H('crusher', 3540, 190, {
                    width: 105,
                    height: 120,
                    travel: 205,
                    speed: 1.25,
                    phase: 0.5
                })
            ],
            {
                difficulty: 4.7,
                atmosphere: 'labyrinth'
            }
        ),

        // 24 — Near-final gauntlet, dense but readable trap cycles.
        T('NIGHTMARE TOWER',
            ['#0b0719', '#24102e', '#ff5bd5', '#6f8cff', '#39204d'],
            4560,
            [
                P(0, 620, 420),
                P(495, 565, 245, 'moving', { axis: 'y', range: 60, speed: 1.2, phase: 0.4 }),
                P(805, 620, 280, 'crumble', { delay: 0.45 }),
                P(1145, 555, 245),
                P(1450, 620, 290, 'vanish', { delay: 0.48, respawn: 2.0 }),
                P(1800, 550, 245, 'moving', { axis: 'x', range: 58, speed: 1.1, phase: 1.6 }),
                P(2110, 620, 300, 'crumble', { delay: 0.44 }),
                P(2470, 555, 250),
                P(2780, 620, 300, 'vanish', { delay: 0.46, respawn: 2.0 }),
                P(3140, 550, 245),
                P(3450, 620, 1110)
            ],
            [
                S(880, 596, 75),
                S(1510, 596, 78),
                S(2180, 596, 80),
                S(2850, 596, 78),
                S(3210, 526, 72)
            ],
            [
                H('laser', 660, 350, {
                    orientation: 'v',
                    length: 190,
                    period: 2.2,
                    on: 0.95,
                    phase: 0.1
                }),
                H('pendulum', 1320, 170, {
                    length: 245,
                    amplitude: 0.78,
                    speed: 1.35,
                    radius: 24,
                    phase: 1.1
                }),
                H('crusher', 1980, 185, {
                    width: 105,
                    height: 125,
                    travel: 210,
                    speed: 1.3,
                    phase: 0.6
                }),
                H('saw', 2380, 430, {
                    axis: 'x',
                    range: 110,
                    speed: 1.55,
                    radius: 24
                }),
                H('falling', 2970, 75, {
                    width: 95,
                    height: 115,
                    triggerRange: 185,
                    speed: 2200,
                    resetDelay: 1.6
                }),
                H('laser', 3340, 360, {
                    orientation: 'h',
                    length: 195,
                    period: 2.2,
                    on: 0.9,
                    phase: 1.2
                }),
                H('drone', 3710, 420, {
                    axis: 'y',
                    range: 100,
                    speed: 1.45,
                    radius: 23
                })
            ],
            {
                difficulty: 4.85,
                atmosphere: 'nightmare'
            }
        ),

        // 25 — Final arena: broad boss-style gauntlet with layered timing.
        T('FINAL DEVIL ARENA',
            ['#100616', '#250d31', '#ff56d9', '#41eaff', '#3c1b49'],
            4800,
            [
                P(0, 620, 480),
                P(555, 570, 250),
                P(870, 620, 300, 'crumble', { delay: 0.42 }),
                P(1230, 550, 260, 'moving', {
                    axis: 'x',
                    range: 62,
                    speed: 1.25,
                    phase: 0.4
                }),
                P(1560, 620, 330),
                P(1950, 555, 260, 'vanish', { delay: 0.46, respawn: 2.0 }),
                P(2280, 620, 320, 'crumble', { delay: 0.42 }),
                P(2660, 550, 260, 'moving', {
                    axis: 'y',
                    range: 58,
                    speed: 1.15,
                    phase: 2.1
                }),
                P(2990, 620, 330),
                P(3380, 550, 260),
                P(3700, 620, 1100)
            ],
            [
                S(950, 596, 82),
                S(1640, 596, 85),
                S(2360, 596, 82),
                S(3060, 596, 88),
                S(3450, 526, 78),
                S(4090, 596, 88)
            ],
            [
                H('pendulum', 700, 150, {
                    length: 250,
                    amplitude: 0.8,
                    speed: 1.4,
                    radius: 25,
                    phase: 0.5
                }),
                H('laser', 1110, 345, {
                    orientation: 'v',
                    length: 205,
                    period: 2.15,
                    on: 0.9,
                    phase: 0.2
                }),
                H('crusher', 1810, 170, {
                    width: 110,
                    height: 130,
                    travel: 225,
                    speed: 1.35,
                    phase: 1.0
                }),
                H('saw', 2170, 435, {
                    axis: 'y',
                    range: 105,
                    speed: 1.6,
                    radius: 25
                }),
                H('laser', 2510, 350, {
                    orientation: 'h',
                    length: 205,
                    period: 2.15,
                    on: 0.9,
                    phase: 1.1
                }),
                H('falling', 2850, 65, {
                    width: 100,
                    height: 120,
                    triggerRange: 195,
                    speed: 2250,
                    resetDelay: 1.5
                }),
                H('pendulum', 3260, 155, {
                    length: 250,
                    amplitude: 0.78,
                    speed: 1.45,
                    radius: 25,
                    phase: 2.0
                }),
                H('crusher', 3550, 165, {
                    width: 110,
                    height: 130,
                    travel: 225,
                    speed: 1.35,
                    phase: 2.4
                }),
                H('drone', 3970, 415, {
                    axis: 'x',
                    range: 115,
                    speed: 1.5,
                    radius: 24
                }),
                H('laser', 4300, 355, {
                    orientation: 'v',
                    length: 185,
                    period: 2.1,
                    on: 0.85,
                    phase: 0.7
                })
            ],
            {
                difficulty: 5,
                atmosphere: 'final-arena'
            }
        )
    ];

    /* ------------------------------------------------------------------------
       05. GAME STATE
       ------------------------------------------------------------------------ */

    const state = {
        mode: 'menu',
        // menu | playing | dying | transition | paused | won

        levelIndex: 0,
        deaths: 0,
        elapsed: 0,
        cameraX: 0,

        shakeTime: 0,
        shakePower: 0,

        transitionTimer: 0,
        deathTimer: 0,

        notificationTimer: 0,
        notificationText: '',

        muted: false,
        audioContext: null,

        lastFrame: 0,
        accumulator: 0,
        rafId: 0,

        running: false,
        pageVisible: true,

        keys: new Set(),
        jumpQueued: false,

        levelTime: 0,

        particles: [],
        ambientParticles: [],
        scenery: [],

        platforms: [],
        spikes: [],
        hazards: [],

        goal: null,
        currentLevel: null,

        rng: seededRandom(20261230)
    };

    const player = {
        x: 0,
        y: 0,

        w: PLAYER.width,
        h: PLAYER.height,

        vx: 0,
        vy: 0,

        grounded: false,
        groundId: null,

        jumpsUsed: 0,
        facing: 1,

        runPhase: 0,
        airTime: 0,

        landSquash: 0,
        blinkTimer: 0,

        invulnerable: 0,
        trailTimer: 0,

        deadOpacity: 1
    };

    /* ------------------------------------------------------------------------
       06. AUDIO — SYNTHESIZED, NO EXTERNAL FILES
       ------------------------------------------------------------------------ */

    function getAudioContext() {
        if (state.muted) return null;

        try {
            const AudioContextClass = window.AudioContext || window.webkitAudioContext;

            if (!AudioContextClass) return null;

            if (!state.audioContext) {
                state.audioContext = new AudioContextClass();
            }

            if (state.audioContext.state === 'suspended') {
                state.audioContext.resume();
            }

            return state.audioContext;

        } catch (error) {
            console.warn('[TRAP DEVIL] Audio is unavailable:', error);
            return null;
        }
    }

    function tone(
        frequency,
        duration = 0.09,
        type = 'sine',
        volume = 0.045,
        slide = 0
    ) {
        const audio = getAudioContext();

        if (!audio) return;

        try {
            const oscillator = audio.createOscillator();
            const gain = audio.createGain();

            const now = audio.currentTime;

            oscillator.type = type;

            oscillator.frequency.setValueAtTime(
                Math.max(25, frequency),
                now
            );

            if (slide) {
                oscillator.frequency.exponentialRampToValueAtTime(
                    Math.max(25, frequency + slide),
                    now + duration
                );
            }

            gain.gain.setValueAtTime(volume, now);

            gain.gain.exponentialRampToValueAtTime(
                0.0001,
                now + duration
            );

            oscillator.connect(gain);
            gain.connect(audio.destination);

            oscillator.start(now);
            oscillator.stop(now + duration + 0.02);

        } catch (error) {
            // Audio failure must never interrupt gameplay.
        }
    }

    function playSound(name) {
        if (state.muted) return;

        switch (name) {

            case 'start':
                tone(420, 0.12, 'triangle', 0.045, 260);
                setTimeout(() => tone(680, 0.15, 'sine', 0.035, 140), 90);
                break;

            case 'jump':
                tone(310, 0.09, 'triangle', 0.04, 250);
                break;

            case 'doubleJump':
                tone(520, 0.11, 'sine', 0.04, 380);
                break;

            case 'land':
                tone(105, 0.045, 'triangle', 0.018, -35);
                break;

            case 'death':
                tone(230, 0.28, 'sawtooth', 0.055, -175);
                setTimeout(() => tone(75, 0.28, 'triangle', 0.03, -35), 100);
                break;

            case 'crumble':
                tone(145, 0.14, 'square', 0.025, -75);
                break;

            case 'checkpoint':
                tone(540, 0.12, 'sine', 0.03, 280);
                break;

            case 'level':
                tone(520, 0.14, 'triangle', 0.04, 260);
                setTimeout(() => tone(770, 0.18, 'sine', 0.04, 180), 100);
                break;

            case 'win':
                tone(520, 0.2, 'sine', 0.04, 180);
                setTimeout(() => tone(660, 0.2, 'sine', 0.04, 210), 130);
                setTimeout(() => tone(880, 0.32, 'triangle', 0.045, 240), 270);
                break;

            case 'laser':
                tone(820, 0.045, 'square', 0.012, -120);
                break;

            default:
                break;
        }
    }

    /* ------------------------------------------------------------------------
       07. LEVEL RUNTIME BUILD / RESET
       ------------------------------------------------------------------------ */

    function buildPlatform(definition, index) {
        const p = {
            id: `platform-${index}`,

            x: definition.x,
            y: definition.y,

            baseX: definition.x,
            baseY: definition.y,

            prevX: definition.x,
            prevY: definition.y,

            w: definition.w,
            h: definition.h ?? 27,

            kind: definition.kind ?? 'solid',
            options: { ...definition },

            time: 0,
            triggerTime: 0,

            broken: false,
            hidden: false,

            respawnTimer: 0,
            flash: 0,

            dx: 0,
            dy: 0
        };

        return p;
    }

    function buildHazard(definition, index) {
        const h = {
            id: `hazard-${index}`,

            type: definition.type,

            x: definition.x,
            y: definition.y,

            baseX: definition.x,
            baseY: definition.y,

            options: { ...definition },

            w: definition.width ?? 44,
            h: definition.height ?? 44,

            radius: definition.radius ?? 22,
            phase: definition.phase ?? index * 0.73,

            time: 0,

            active: true,
            warning: false,

            angle: 0,

            bobX: definition.x,
            bobY: definition.y,

            velocityY: 0,

            fallingState: 'idle',
            resetTimer: 0,

            pulse: 0
        };

        return h;
    }

    function makeScenery(level, seed) {
        const rng = seededRandom(seed * 997 + 71);

        const stars = [];
        const structures = [];
        const particles = [];

        for (let i = 0; i < 165; i++) {
            stars.push({
                x: rng() * level.worldWidth,
                y: rng() * 545,

                size: randRange(rng, 0.7, 2.5),
                alpha: randRange(rng, 0.22, 0.85),

                speed: randRange(rng, 0.025, 0.13),
                phase: rng() * Math.PI * 2
            });
        }

        for (let i = 0; i < Math.ceil(level.worldWidth / 420) + 8; i++) {
            const x = i * 420 + randRange(rng, -100, 100);

            const width = randRange(rng, 100, 310);
            const height = randRange(rng, 110, 390);

            structures.push({
                x,

                y: 610 - height,

                w: width,
                h: height,

                parallax: randRange(rng, 0.10, 0.27),

                seed: rng(),
                lamp: rng() > 0.4
            });
        }

        for (let i = 0; i < 48; i++) {
            particles.push({
                x: rng() * VIEW.width,
                y: rng() * VIEW.height,

                size: randRange(rng, 1, 3),
                speed: randRange(rng, 8, 27),
                drift: randRange(rng, -7, 7),

                phase: rng() * Math.PI * 2
            });
        }

        return { stars, structures, particles };
    }

    function currentLevel() {
        return LEVELS[state.levelIndex];
    }

    function updateHUD() {
        const level = currentLevel();

        setText(
            UI.currentLevel,
            String(state.levelIndex + 1).padStart(2, '0')
        );

        setText(UI.totalLevels, String(LEVELS.length));
        setText(UI.levelName, level.name);

        setText(
            UI.deaths,
            String(state.deaths).padStart(3, '0')
        );

        updateProgress();
    }

    function updateProgress() {
        const level = currentLevel();

        const ratio = clamp(
            (player.x + player.w * 0.5) / level.goalX,
            0,
            1
        );

        if (UI.progress) {
            UI.progress.style.width = `${(ratio * 100).toFixed(2)}%`;
        }

        if (UI.progressTrack) {
            UI.progressTrack.setAttribute(
                'aria-valuenow',
                String(Math.round(ratio * 100))
            );
        }
    }

    function resetLevelRuntime() {
        const level = currentLevel();

        state.currentLevel = level;
        state.levelTime = 0;
        state.cameraX = 0;

        state.particles = [];

        state.platforms = level.platforms.map(buildPlatform);
        state.spikes = level.spikes.map((spike) => ({ ...spike }));
        state.hazards = level.hazards.map(buildHazard);

        state.goal = {
            x: level.goalX,
            y: 0,
            w: 48,
            h: 104,
            phase: 0
        };

        const endPlatform = state.platforms
            .filter((platform) =>
                level.goalX >= platform.x - 30 &&
                level.goalX <= platform.x + platform.w + 30
            )
            .sort((a, b) => Math.abs(a.y - 620) - Math.abs(b.y - 620))[0];

        const goalPlatform = endPlatform || state.platforms[state.platforms.length - 1];

        state.goal.y = goalPlatform.y - state.goal.h + 2;

        const spawnPlatform = state.platforms
            .filter((platform) =>
                level.spawnX >= platform.x &&
                level.spawnX <= platform.x + platform.w
            )
            .sort((a, b) => a.y - b.y)[0] || state.platforms[0];

        player.x = level.spawnX;
        player.y = spawnPlatform.y - player.h;

        player.vx = 0;
        player.vy = 0;

        player.grounded = true;
        player.groundId = spawnPlatform.id;

        player.jumpsUsed = 0;
        player.facing = 1;

        player.runPhase = 0;
        player.airTime = 0;

        player.landSquash = 0;
        player.blinkTimer = 1.8;

        player.invulnerable = 0.35;
        player.trailTimer = 0;

        player.deadOpacity = 1;

        state.scenery = makeScenery(level, state.levelIndex + 1);

        state.rng = seededRandom(
            (state.levelIndex + 1) * 100003 + 19
        );

        updateHUD();

        setText(UI.status, 'REACH THE EXIT PORTAL');
    }

    /*
       This is the only respawn path. It rebuilds every mutable platform and
       hazard from the authored level definition, then places the player at
       spawnX and the start platform. There are intentionally NO checkpoints.
    */

    function restartFromLevelStart() {
        resetLevelRuntime();

        state.mode = 'playing';

        state.deathTimer = 0;
        state.transitionTimer = 0;

        state.shakeTime = 0;
        state.shakePower = 0;

        setText(UI.status, 'LEVEL RESTARTED — REACH THE EXIT');

        updatePauseButton();
    }

    function loadLevel(index) {
        state.levelIndex = clamp(index, 0, LEVELS.length - 1);

        resetLevelRuntime();

        state.mode = 'playing';
        state.elapsed = 0;

        state.transitionTimer = 0;
        state.deathTimer = 0;

        state.shakeTime = 0;
        state.shakePower = 0;

        updatePauseButton();

        showNotification(
            `LEVEL ${String(state.levelIndex + 1).padStart(2, '0')}  //  ${currentLevel().name}`
        );
    }

    /* ------------------------------------------------------------------------
       08. OVERLAY / MENU / UI STATE
       ------------------------------------------------------------------------ */

    function setOverlay({
        kicker,
        title,
        message,
        hint,
        primary,
        secondary = null
    }) {
        if (!UI.overlay) return;

        UI.overlay.hidden = false;
        UI.overlay.style.display = 'flex';

        if (UI.overlayKicker) setText(UI.overlayKicker, kicker);

        if (UI.overlayTitle) UI.overlayTitle.innerHTML = title;

        if (UI.overlayMessage) setText(UI.overlayMessage, message);
        if (UI.overlayHint) setText(UI.overlayHint, hint);

        if (UI.primary) {
            UI.primary.innerHTML = `${primary} <span>→</span>`;
            UI.primary.hidden = false;
        }

        if (UI.secondary) {
            UI.secondary.hidden = !secondary;

            if (secondary) {
                setText(UI.secondary, secondary);
            }
        }
    }

    function hideOverlay() {
        if (UI.overlay) {
            UI.overlay.hidden = true;
            UI.overlay.style.display = 'none';
        }
    }

    function updatePauseButton() {
        if (!UI.pause) return;

        UI.pause.disabled = !['playing', 'paused'].includes(state.mode);

        UI.pause.setAttribute(
            'aria-label',
            state.mode === 'paused' ? 'Resume game' : 'Pause game'
        );

        const firstSpan = UI.pause.querySelector('span:first-child');

        if (firstSpan) {
            setText(
                firstSpan,
                state.mode === 'paused' ? '▶' : 'Ⅱ'
            );
        }
    }

    function showNotification(message, duration = 1.5) {
        state.notificationText = message;
        state.notificationTimer = duration;

        if (UI.notification) {
            setText(UI.notification, message);
            UI.notification.hidden = false;
        }
    }

    function startGame() {
        getAudioContext();

        state.deaths = 0;

        setText(UI.deaths, '000');

        loadLevel(0);

        state.mode = 'playing';

        hideOverlay();
        updatePauseButton();

        playSound('start');
    }

    function pauseGame() {
        if (state.mode !== 'playing') return;

        state.mode = 'paused';

        state.keys.clear();
        state.jumpQueued = false;

        setOverlay({
            kicker: 'SYSTEM PAUSED',

            title: 'GAME <span>PAUSED</span>',

            message:
                'The arena is frozen. Catch your breath, then return to the challenge.',

            hint:
                `LEVEL ${String(state.levelIndex + 1).padStart(2, '0')}  •  ${currentLevel().name}`,

            primary: 'RESUME GAME',
            secondary: 'RESTART LEVEL'
        });

        updatePauseButton();
    }

    function resumeGame() {
        if (state.mode !== 'paused') return;

        state.mode = 'playing';

        hideOverlay();
        updatePauseButton();

        getAudioContext();
    }

    function togglePause() {
        if (state.mode === 'playing') {
            pauseGame();
        } else if (state.mode === 'paused') {
            resumeGame();
        }
    }

    function toggleSound() {
        state.muted = !state.muted;

        if (UI.soundIcon) {
            setText(UI.soundIcon, state.muted ? '×' : '♫');
        }

        if (UI.sound) {
            UI.sound.setAttribute(
                'aria-pressed',
                String(!state.muted)
            );

            UI.sound.setAttribute(
                'aria-label',
                state.muted ? 'Enable sound' : 'Mute sound'
            );
        }

        if (!state.muted) {
            getAudioContext();
            tone(620, 0.08, 'sine', 0.025, 100);
        }
    }

    function finishCampaign() {
        state.mode = 'won';

        updatePauseButton();

        playSound('win');

        setOverlay({
            kicker: 'MISSION COMPLETE',

            title: 'YOU <span>ESCAPED!</span>',

            message:
                `You conquered all ${LEVELS.length} sectors. Total deaths: ${state.deaths}. The Devil has been defeated.`,

            hint: 'CAMPAIGN CLEARED  •  ALL 25 LEVELS COMPLETE',

            primary: 'PLAY AGAIN',
            secondary: null
        });
    }

    /* ------------------------------------------------------------------------
       09. PARTICLE SYSTEM
       ------------------------------------------------------------------------ */

    function emitParticles(x, y, color, count = 12, force = 1) {
        for (let i = 0; i < count; i++) {
            const angle = state.rng() * Math.PI * 2;

            const speed = randRange(state.rng, 70, 330) * force;
            const life = randRange(state.rng, 0.24, 0.78);

            state.particles.push({
                x,
                y,

                vx: Math.cos(angle) * speed,

                vy:
                    Math.sin(angle) * speed -
                    randRange(state.rng, 15, 120),

                life,
                maxLife: life,

                size: randRange(state.rng, 2, 6),

                color,

                gravity: randRange(state.rng, 300, 780),
                drag: randRange(state.rng, 0.7, 0.96)
            });
        }
    }

    function updateParticles(dt) {
        for (const particle of state.particles) {
            particle.x += particle.vx * dt;
            particle.y += particle.vy * dt;

            particle.vy += particle.gravity * dt;

            particle.vx *= Math.pow(particle.drag, dt * 60);

            particle.life -= dt;
        }

        state.particles = state.particles.filter(
            (particle) => particle.life > 0
        );
    }

    /* ------------------------------------------------------------------------
       10. PLATFORM + HAZARD SIMULATION
       ------------------------------------------------------------------------ */

    function updatePlatforms(dt) {
        for (const platform of state.platforms) {
            platform.prevX = platform.x;
            platform.prevY = platform.y;

            platform.dx = 0;
            platform.dy = 0;

            platform.time += dt;

            platform.flash = Math.max(0, platform.flash - dt);

            if (platform.kind === 'moving') {
                const axis = platform.options.axis ?? 'y';
                const range = platform.options.range ?? 55;
                const speed = platform.options.speed ?? 0.8;
                const phase = platform.options.phase ?? 0;

                const offset =
                    Math.sin(state.levelTime * speed + phase) * range;

                if (axis === 'x') {
                    platform.x = platform.baseX + offset;
                } else {
                    platform.y = platform.baseY + offset;
                }
            }

            if (
                platform.kind === 'crumble' ||
                platform.kind === 'fake' ||
                platform.kind === 'vanish'
            ) {
                if (platform.triggerTime > 0) {
                    platform.triggerTime += dt;

                    const delay = platform.options.delay ?? 0.6;

                    if (platform.triggerTime >= delay && !platform.hidden) {
                        platform.hidden = true;
                        platform.flash = 0.4;

                        if (platform.kind !== 'vanish') {
                            platform.broken = true;
                        }

                        playSound('crumble');

                        emitParticles(
                            platform.x + platform.w * 0.5,
                            platform.y + 7,
                            '#f3a5ff',
                            10,
                            0.55
                        );
                    }
                }

                if (platform.kind === 'vanish' && platform.hidden) {
                    platform.respawnTimer += dt;

                    if (
                        platform.respawnTimer >=
                        (platform.options.respawn ?? 2.0)
                    ) {
                        platform.hidden = false;
                        platform.triggerTime = 0;
                        platform.respawnTimer = 0;
                        platform.flash = 0.25;
                    }
                }
            }

            platform.dx = platform.x - platform.prevX;
            platform.dy = platform.y - platform.prevY;
        }

        // Carry a player standing on a moving surface with the surface.
        if (player.groundId) {
            const support = state.platforms.find(
                (platform) => platform.id === player.groundId
            );

            if (support && !support.broken && !support.hidden) {
                player.x += support.dx;
                player.y += support.dy;
            }
        }
    }

    function updateHazards(dt) {
        for (const hazard of state.hazards) {
            hazard.time += dt;

            const o = hazard.options;

            const speed = o.speed ?? 1;
            const phase = o.phase ?? 0;

            switch (hazard.type) {

                case 'saw':
                case 'orb':
                case 'drone': {
                    const offset =
                        Math.sin(state.levelTime * speed + phase) *
                        (o.range ?? 70);

                    hazard.x =
                        hazard.baseX + (o.axis === 'x' ? offset : 0);

                    hazard.y =
                        hazard.baseY + (o.axis === 'y' ? offset : 0);

                    break;
                }

                case 'laser': {
                    const period = Math.max(0.5, o.period ?? 3);

                    const phaseTime = mod(
                        state.levelTime + phase,
                        period
                    );

                    const onTime = o.on ?? period * 0.42;

                    hazard.active = phaseTime < onTime;

                    hazard.warning =
                        phaseTime >= onTime &&
                        phaseTime < onTime + 0.24;

                    break;
                }

                case 'crusher': {
                    const travel = o.travel ?? 150;

                    const pulse =
                        (Math.sin(state.levelTime * speed + phase) + 1) * 0.5;

                    hazard.y = hazard.baseY + pulse * travel;

                    hazard.w = o.width ?? 86;
                    hazard.h = o.height ?? 100;

                    break;
                }

                case 'pendulum': {
                    hazard.angle =
                        Math.sin(state.levelTime * speed + phase) *
                        (o.amplitude ?? 0.65);

                    const length = o.length ?? 220;

                    hazard.bobX =
                        hazard.baseX + Math.sin(hazard.angle) * length;

                    hazard.bobY =
                        hazard.baseY + Math.cos(hazard.angle) * length;

                    hazard.radius = o.radius ?? 23;

                    break;
                }

                case 'falling': {
                    if (hazard.fallingState === 'idle') {
                        const nearX = Math.abs(
                            (player.x + player.w * 0.5) -
                            (hazard.baseX + hazard.w * 0.5)
                        );

                        if (
                            nearX < (o.triggerRange ?? 175) &&
                            player.y > hazard.baseY - 320
                        ) {
                            hazard.fallingState = 'warning';
                            hazard.resetTimer = 0;
                        }

                    } else if (hazard.fallingState === 'warning') {
                        hazard.resetTimer += dt;

                        if (hazard.resetTimer > 0.48) {
                            hazard.fallingState = 'falling';
                            hazard.velocityY = 0;
                        }

                    } else if (hazard.fallingState === 'falling') {
                        hazard.velocityY += (o.speed ?? 1800) * dt;
                        hazard.y += hazard.velocityY * dt;

                        if (hazard.y > 620 - hazard.h) {
                            hazard.y = 620 - hazard.h;

                            hazard.fallingState = 'resting';
                            hazard.resetTimer = 0;

                            emitParticles(
                                hazard.x + hazard.w / 2,
                                hazard.y + hazard.h,
                                '#ff9b72',
                                12,
                                0.6
                            );
                        }

                    } else if (hazard.fallingState === 'resting') {
                        hazard.resetTimer += dt;

                        if (hazard.resetTimer > (o.resetDelay ?? 1.6)) {
                            hazard.fallingState = 'returning';
                        }

                    } else if (hazard.fallingState === 'returning') {
                        hazard.y = lerp(
                            hazard.y,
                            hazard.baseY,
                            clamp(dt * 4, 0, 1)
                        );

                        if (Math.abs(hazard.y - hazard.baseY) < 3) {
                            hazard.y = hazard.baseY;
                            hazard.fallingState = 'idle';
                        }
                    }

                    hazard.w = o.width ?? 80;
                    hazard.h = o.height ?? 95;

                    break;
                }

                default:
                    break;
            }
        }
    }

    /* ------------------------------------------------------------------------
       11. PLAYER CONTROLLER + COLLISION
       ------------------------------------------------------------------------ */

    function queueJump() {
        if (state.mode === 'playing') {
            state.jumpQueued = true;
        }
    }

    function performJump() {
        if (!state.jumpQueued || state.mode !== 'playing') return;

        state.jumpQueued = false;

        if (player.grounded) {
            player.vy = -PHYSICS.jumpVelocity;

            player.grounded = false;
            player.groundId = null;

            player.jumpsUsed = 1;
            player.airTime = 0;

            playSound('jump');

            emitParticles(
                player.x + player.w / 2,
                player.y + player.h,
                currentLevel().colors[2],
                7,
                0.32
            );

        } else if (player.jumpsUsed < 2) {
            player.vy = -PHYSICS.doubleJumpVelocity;

            player.jumpsUsed = 2;
            player.airTime = 0;

            playSound('doubleJump');

            emitParticles(
                player.x + player.w / 2,
                player.y + player.h * 0.55,
                currentLevel().colors[3],
                13,
                0.45
            );
        }
    }

    function playerCollisionBox() {
        return {
            x: player.x + 8,
            y: player.y + 5,

            w: player.w - 16,
            h: player.h - 7
        };
    }

    function collideWithPlatforms(oldBottom, dt) {
        const body = playerCollisionBox();

        let landedOn = null;

        if (player.vy >= 0) {
            for (const platform of state.platforms) {
                if (platform.broken || platform.hidden) continue;

                const horizontal =
                    body.x + body.w > platform.x + 2 &&
                    body.x < platform.x + platform.w - 2;

                const crossedTop =
                    oldBottom <= platform.y + 13 &&
                    body.y + body.h >= platform.y &&
                    body.y + body.h <= platform.y + platform.h + 16;

                if (horizontal && crossedTop) {
                    if (!landedOn || platform.y < landedOn.y) {
                        landedOn = platform;
                    }
                }
            }
        }

        if (landedOn) {
            const wasAirborne = !player.grounded;
            const impactSpeed = player.vy;

            player.y = landedOn.y - player.h + 2;
            player.vy = 0;

            player.grounded = true;
            player.groundId = landedOn.id;

            player.jumpsUsed = 0;
            player.airTime = 0;

            if (wasAirborne && impactSpeed > 390) {
                player.landSquash = 0.16;

                playSound('land');

                emitParticles(
                    player.x + player.w / 2,
                    landedOn.y + 2,
                    currentLevel().colors[2],
                    5,
                    0.2
                );
            }

            if (
                landedOn.kind === 'crumble' ||
                landedOn.kind === 'fake' ||
                landedOn.kind === 'vanish'
            ) {
                if (landedOn.triggerTime === 0) {
                    landedOn.triggerTime = 0.001;
                }
            }

            if (landedOn.kind === 'spring') {
                player.vy = -PHYSICS.jumpVelocity * 1.24;

                player.grounded = false;
                player.groundId = null;

                player.jumpsUsed = 1;
                player.landSquash = 0.2;

                tone(680, 0.1, 'sine', 0.04, 320);

                emitParticles(
                    player.x + player.w / 2,
                    landedOn.y,
                    '#ff75e8',
                    15,
                    0.65
                );
            }

            if (landedOn.kind === 'conveyor') {
                player.x +=
                    (landedOn.options.beltSpeed ?? 100) * dt;
            }

        } else if (player.grounded) {
            const support = state.platforms.find(
                (platform) => platform.id === player.groundId
            );

            if (!support || support.broken || support.hidden) {
                player.grounded = false;
                player.groundId = null;

            } else {
                const within =
                    body.x + body.w > support.x &&
                    body.x < support.x + support.w;

                if (!within) {
                    player.grounded = false;
                    player.groundId = null;
                }
            }
        }
    }

    function spikeCollision(body, spike) {
        // Slightly inset collision rectangle keeps the visual triangular tip fair.
        const hit = {
            x: spike.x + 5,
            y: spike.y + 7,

            w: Math.max(0, spike.w - 10),
            h: Math.max(0, spike.h - 7)
        };

        return rectsOverlap(body, hit);
    }

    function hazardCollision(body, hazard) {
        const o = hazard.options;

        switch (hazard.type) {

            case 'saw':
            case 'orb':
            case 'drone':
                return circleRectOverlap(
                    hazard.x,
                    hazard.y,
                    hazard.radius,
                    body
                );

            case 'laser': {
                if (!hazard.active) return false;

                const beam = o.orientation === 'h'
                    ? {
                        x: hazard.x,
                        y: hazard.y,
                        w: o.length ?? 170,
                        h: 9
                    }
                    : {
                        x: hazard.x,
                        y: hazard.y,
                        w: 9,
                        h: o.length ?? 170
                    };

                return rectsOverlap(body, beam);
            }

            case 'crusher':
            case 'falling':

                if (
                    hazard.type === 'falling' &&
                    hazard.fallingState === 'idle'
                ) {
                    return false;
                }

                if (
                    hazard.type === 'falling' &&
                    hazard.fallingState === 'warning'
                ) {
                    return false;
                }

                return rectsOverlap(body, {
                    x: hazard.x,
                    y: hazard.y,
                    w: hazard.w,
                    h: hazard.h
                });

            case 'pendulum':
                return circleRectOverlap(
                    hazard.bobX,
                    hazard.bobY,
                    hazard.radius,
                    body
                );

            default:
                return false;
        }
    }

    function damagePlayer() {
        if (
            state.mode !== 'playing' ||
            player.invulnerable > 0
        ) {
            return;
        }

        state.mode = 'dying';

        state.deaths += 1;
        state.deathTimer = 0.78;

        player.deadOpacity = 1;

        state.shakeTime = 0.38;
        state.shakePower = 13;

        state.keys.clear();
        state.jumpQueued = false;

        setText(
            UI.deaths,
            String(state.deaths).padStart(3, '0')
        );

        setText(
            UI.status,
            'ELIMINATED — RETURNING TO LEVEL START'
        );

        playSound('death');

        emitParticles(
            player.x + player.w / 2,
            player.y + player.h / 2,
            '#ff4dcb',
            25,
            1.1
        );

        emitParticles(
            player.x + player.w / 2,
            player.y + player.h / 2,
            '#36eaff',
            17,
            0.85
        );
    }

    function updatePlayer(dt) {
        performJump();

        const left = state.keys.has('left');
        const right = state.keys.has('right');

        const direction =
            (right ? 1 : 0) - (left ? 1 : 0);

        if (direction !== 0) {
            const acceleration = player.grounded
                ? PHYSICS.groundAcceleration
                : PHYSICS.airAcceleration;

            player.vx += direction * acceleration * dt;

            player.vx = clamp(
                player.vx,
                -PHYSICS.maxSpeed,
                PHYSICS.maxSpeed
            );

            player.facing = direction;

        } else {
            const friction = player.grounded
                ? PHYSICS.groundFriction
                : PHYSICS.airFriction;

            const reduction = friction * dt;

            if (Math.abs(player.vx) <= reduction) {
                player.vx = 0;
            } else {
                player.vx -= Math.sign(player.vx) * reduction;
            }
        }

        const oldBottom = player.y + player.h;
        const wasGrounded = player.grounded;

        player.x += player.vx * dt;

        player.x = clamp(
            player.x,
            0,
            currentLevel().worldWidth - player.w
        );

        player.vy += PHYSICS.gravity * dt;

        player.vy = Math.min(
            player.vy,
            PHYSICS.terminalVelocity
        );

        player.y += player.vy * dt;

        player.grounded = false;

        collideWithPlatforms(oldBottom, dt);

        if (!player.grounded) {
            player.airTime += dt;
        }

        if (
            player.grounded &&
            Math.abs(player.vx) > 35
        ) {
            player.runPhase += dt * (
                8.5 + Math.abs(player.vx) * 0.018
            );
        } else {
            player.runPhase += dt * 1.4;
        }

        player.landSquash = Math.max(
            0,
            player.landSquash - dt
        );

        player.invulnerable = Math.max(
            0,
            player.invulnerable - dt
        );

        player.blinkTimer -= dt;

        if (player.blinkTimer <= 0) {
            player.blinkTimer = randRange(state.rng, 2.2, 5.5);
        }

        if (player.y > VIEW.height + 260) {
            damagePlayer();
            return;
        }

        const body = playerCollisionBox();

        for (const spike of state.spikes) {
            if (spikeCollision(body, spike)) {
                damagePlayer();
                return;
            }
        }

        for (const hazard of state.hazards) {
            if (hazardCollision(body, hazard)) {
                damagePlayer();
                return;
            }
        }

        // Portal contact advances the campaign.
        const portalBox = {
            x: state.goal.x + 7,
            y: state.goal.y + 7,

            w: state.goal.w - 14,
            h: state.goal.h - 9
        };

        if (rectsOverlap(body, portalBox)) {
            completeLevel();
            return;
        }

        // Tiny cyan foot-trail while sprinting; disabled in the air.
        player.trailTimer -= dt;

        if (
            player.grounded &&
            Math.abs(player.vx) > 240 &&
            player.trailTimer <= 0
        ) {
            player.trailTimer = 0.045;

            emitParticles(
                player.x + player.w / 2 - player.facing * 9,
                player.y + player.h - 3,
                currentLevel().colors[2],
                1,
                0.12
            );
        }

        if (wasGrounded && !player.grounded) {
            player.airTime = 0;
        }
    }

    /* ------------------------------------------------------------------------
       12. LEVEL FLOW — DEATH / CLEAR / RESTART
       ------------------------------------------------------------------------ */

    function completeLevel() {
        if (state.mode !== 'playing') return;

        state.mode = 'transition';

        state.transitionTimer = 0.9;

        state.shakeTime = 0.22;
        state.shakePower = 4;

        setText(
            UI.status,
            'EXIT REACHED — SECTOR CLEARED'
        );

        playSound('level');

        emitParticles(
            state.goal.x + state.goal.w / 2,
            state.goal.y + state.goal.h / 2,
            currentLevel().colors[2],
            32,
            1.15
        );

        showNotification(
            `SECTOR ${String(state.levelIndex + 1).padStart(2, '0')} CLEARED`
        );
    }

    function advanceLevel() {
        if (state.levelIndex + 1 >= LEVELS.length) {
            finishCampaign();
        } else {
            loadLevel(state.levelIndex + 1);
        }
    }

    function updateStateTimers(dt) {
        if (state.notificationTimer > 0) {
            state.notificationTimer -= dt;

            if (
                state.notificationTimer <= 0 &&
                UI.notification
            ) {
                UI.notification.hidden = true;
            }
        }

        if (state.shakeTime > 0) {
            state.shakeTime = Math.max(
                0,
                state.shakeTime - dt
            );
        }

        if (state.mode === 'dying') {
            state.deathTimer -= dt;

            player.deadOpacity = clamp(
                state.deathTimer / 0.55,
                0,
                1
            );

            if (state.deathTimer <= 0) {
                // Full deterministic reset: same level, first platform, no checkpoint.
                restartFromLevelStart();

                showNotification('BACK TO THE BEGINNING');
            }

        } else if (state.mode === 'transition') {
            state.transitionTimer -= dt;

            if (state.transitionTimer <= 0) {
                advanceLevel();
            }
        }
    }

    /* ------------------------------------------------------------------------
       13. CAMERA + WORLD UPDATE
       ------------------------------------------------------------------------ */

    function updateCamera(dt) {
        const target = clamp(
            player.x + player.w * 0.5 - VIEW.width * 0.39,
            0,
            Math.max(
                0,
                currentLevel().worldWidth - VIEW.width
            )
        );

        state.cameraX = lerp(
            state.cameraX,
            target,
            1 - Math.pow(0.0008, dt)
        );
    }

    function updateAmbient(dt) {
        state.elapsed += dt;

        if (state.scenery && state.scenery.particles) {
            for (const particle of state.scenery.particles) {
                particle.y += particle.speed * dt;
                particle.x += particle.drift * dt;

                if (particle.y > VIEW.height + 10) {
                    particle.y = -10;
                    particle.x = state.rng() * VIEW.width;
                }

                if (particle.x < -10) {
                    particle.x = VIEW.width + 10;
                }

                if (particle.x > VIEW.width + 10) {
                    particle.x = -10;
                }
            }
        }
    }

    function update(dt) {
        updateAmbient(dt);
        updateParticles(dt);
        updateStateTimers(dt);

        if (state.mode !== 'playing') return;

        state.levelTime += dt;

        updatePlatforms(dt);
        updateHazards(dt);

        updatePlayer(dt);
        updateCamera(dt);

        updateProgress();
    }

    /* ------------------------------------------------------------------------
       14. BACKGROUND / PARALLAX / INDUSTRIAL SCENERY
       ------------------------------------------------------------------------ */

    function drawBackground() {
        const level = currentLevel();
        const colors = level.colors;

        const gradient = ctx.createLinearGradient(
            0, 0,
            VIEW.width, VIEW.height
        );

        gradient.addColorStop(0, colors[0]);
        gradient.addColorStop(0.52, colors[1]);
        gradient.addColorStop(1, '#02040b');

        ctx.fillStyle = gradient;
        ctx.fillRect(0, 0, VIEW.width, VIEW.height);

        const glow1 = ctx.createRadialGradient(
            210, 170, 5,
            210, 170, 520
        );

        glow1.addColorStop(0, `${colors[2]}30`);
        glow1.addColorStop(1, `${colors[2]}00`);

        ctx.fillStyle = glow1;
        ctx.fillRect(0, 0, VIEW.width, VIEW.height);

        const glow2 = ctx.createRadialGradient(
            1050, 430, 10,
            1050, 430, 500
        );

        glow2.addColorStop(0, `${colors[3]}24`);
        glow2.addColorStop(1, `${colors[3]}00`);

        ctx.fillStyle = glow2;
        ctx.fillRect(0, 0, VIEW.width, VIEW.height);

        // Deep-space diagonal hatch texture.
        ctx.save();

        ctx.strokeStyle = 'rgba(66, 150, 190, 0.075)';
        ctx.lineWidth = 1;

        const hatchOffset = mod(-state.cameraX * 0.13, 34);

        for (
            let x = -VIEW.height;
            x < VIEW.width + VIEW.height;
            x += 34
        ) {
            ctx.beginPath();

            ctx.moveTo(x + hatchOffset, 0);

            ctx.lineTo(
                x + hatchOffset + VIEW.height,
                VIEW.height
            );

            ctx.stroke();
        }

        ctx.restore();

        // Slow parallax skyline / machinery silhouettes.
        for (const structure of state.scenery.structures) {
            const x = structure.x - state.cameraX * structure.parallax;

            const wrappedX =
                mod(x, VIEW.width + 500) - 250;

            if (
                wrappedX > VIEW.width + 20 ||
                wrappedX + structure.w < -20
            ) {
                continue;
            }

            ctx.fillStyle = 'rgba(4, 8, 21, 0.62)';

            ctx.fillRect(
                wrappedX,
                structure.y,
                structure.w,
                structure.h
            );

            ctx.strokeStyle = 'rgba(73, 123, 185, 0.16)';
            ctx.lineWidth = 2;

            ctx.strokeRect(
                wrappedX + 5,
                structure.y + 5,
                structure.w - 10,
                structure.h - 5
            );

            const windowRows = Math.floor(structure.h / 42);

            const windowCols = Math.max(
                1,
                Math.floor(structure.w / 38)
            );

            for (let row = 0; row < windowRows; row++) {
                for (let col = 0; col < windowCols; col++) {
                    if (
                        (
                            row * 7 +
                            col * 3 +
                            Math.floor(structure.seed * 100)
                        ) % 5 > 1
                    ) {
                        continue;
                    }

                    const wx = wrappedX + 17 + col * 35;
                    const wy = structure.y + 20 + row * 39;

                    ctx.fillStyle =
                        `${colors[2]}${Math.floor(
                            22 + 22 * Math.sin(
                                state.elapsed * 1.5 + row + col
                            )
                        ).toString(16).padStart(2, '0')}`;

                    ctx.fillRect(wx, wy, 5, 12);
                }
            }

            if (structure.lamp) {
                const lx = wrappedX + structure.w * 0.5;

                ctx.save();

                ctx.strokeStyle = `${colors[3]}55`;
                ctx.lineWidth = 2;

                ctx.beginPath();
                ctx.moveTo(lx, structure.y);
                ctx.lineTo(lx, structure.y + 40);
                ctx.stroke();

                ctx.shadowColor = colors[3];
                ctx.shadowBlur = 20;

                ctx.fillStyle = colors[3];

                ctx.beginPath();

                ctx.ellipse(
                    lx,
                    structure.y + 45,
                    6,
                    12,
                    0,
                    0,
                    Math.PI * 2
                );

                ctx.fill();

                ctx.restore();
            }
        }

        // Starfield lives in world space and moves at different parallax speeds.
        for (const star of state.scenery.stars) {
            const x = mod(
                star.x - state.cameraX * star.speed,
                VIEW.width + 20
            ) - 10;

            const twinkle =
                0.55 +
                0.45 * Math.sin(state.elapsed * 2.4 + star.phase);

            ctx.globalAlpha = star.alpha * twinkle;

            ctx.fillStyle =
                star.size > 1.8 ? colors[2] : '#8bcfff';

            ctx.shadowColor = colors[2];
            ctx.shadowBlur = star.size > 1.8 ? 9 : 3;

            ctx.beginPath();
            ctx.arc(x, star.y, star.size, 0, Math.PI * 2);
            ctx.fill();
        }

        ctx.globalAlpha = 1;
        ctx.shadowBlur = 0;

        // Foreground floating dust.
        for (const particle of state.scenery.particles) {
            const alpha =
                0.2 +
                0.24 * (
                    0.5 +
                    0.5 * Math.sin(
                        state.elapsed * 2 + particle.phase
                    )
                );

            ctx.globalAlpha = alpha;
            ctx.fillStyle = colors[2];

            ctx.fillRect(
                particle.x,
                particle.y,
                particle.size,
                particle.size
            );
        }

        ctx.globalAlpha = 1;

        // Long atmospheric floor glow.
        const floorGlow = ctx.createLinearGradient(
            0, 555,
            0, 720
        );

        floorGlow.addColorStop(0, `${colors[2]}00`);
        floorGlow.addColorStop(0.55, `${colors[2]}0c`);
        floorGlow.addColorStop(1, `${colors[3]}13`);

        ctx.fillStyle = floorGlow;
        ctx.fillRect(0, 555, VIEW.width, 165);
    }

    function drawWorldPipes() {
        const theme = currentLevel().colors;

        ctx.save();

        ctx.lineWidth = 4;
        ctx.strokeStyle = `${theme[3]}28`;

        ctx.shadowColor = theme[3];
        ctx.shadowBlur = 8;

        for (let i = 0; i < 5; i++) {
            const x =
                mod(
                    i * 375 - state.cameraX * 0.45,
                    VIEW.width + 250
                ) - 125;

            const top = 115 + (i % 3) * 45;

            ctx.beginPath();

            ctx.moveTo(x, -10);
            ctx.lineTo(x, top);
            ctx.lineTo(x + 62, top);
            ctx.lineTo(x + 62, top + 92);

            ctx.stroke();

            ctx.fillStyle = '#101a2d';

            ctx.fillRect(x - 6, top - 5, 12, 10);
            ctx.fillRect(x + 56, top + 38, 12, 10);
        }

        // Hanging chains, a recurring industrial visual motif.
        for (let i = 0; i < 4; i++) {
            const x =
                mod(
                    180 + i * 380 - state.cameraX * 0.62,
                    VIEW.width + 180
                ) - 90;

            const length = 95 + (i % 3) * 30;

            ctx.strokeStyle = 'rgba(91, 116, 157, 0.35)';
            ctx.lineWidth = 8;

            ctx.beginPath();

            ctx.moveTo(x, 0);

            ctx.bezierCurveTo(
                x + 18,
                length * 0.25,
                x - 12,
                length * 0.7,
                x + 20,
                length
            );

            ctx.stroke();

            ctx.strokeStyle = 'rgba(3, 7, 17, 0.75)';
            ctx.lineWidth = 3;

            ctx.stroke();
        }

        ctx.restore();
    }

    /* ------------------------------------------------------------------------
       15. PLATFORM RENDERING
       ------------------------------------------------------------------------ */

    function drawPlatform(platform) {
        if (platform.broken) return;

        const x = platform.x - state.cameraX;

        if (
            x + platform.w < -30 ||
            x > VIEW.width + 30
        ) {
            return;
        }

        const colors = currentLevel().colors;

        const y = platform.y;
        const w = platform.w;
        const h = platform.h;

        const isMoving = platform.kind === 'moving';

        const isCrumble =
            platform.kind === 'crumble' ||
            platform.kind === 'fake' ||
            platform.kind === 'vanish';

        const isSpring = platform.kind === 'spring';
        const isConveyor = platform.kind === 'conveyor';

        if (
            platform.kind === 'fake' &&
            !platform.hidden &&
            platform.triggerTime === 0
        ) {
            ctx.globalAlpha =
                0.36 + 0.12 * Math.sin(state.elapsed * 4 + platform.x);
        }

        if (
            platform.kind === 'vanish' &&
            platform.hidden
        ) {
            ctx.globalAlpha = 0.18;
        }

        const fill = ctx.createLinearGradient(
            0,
            y,
            0,
            y + h + 20
        );

        fill.addColorStop(
            0,
            isMoving ? '#172743' : '#101a2b'
        );

        fill.addColorStop(1, '#050914');

        ctx.fillStyle = fill;
        ctx.fillRect(x, y, w, h + 22);

        ctx.save();

        ctx.shadowColor =
            isCrumble
                ? '#ff65d7'
                : isSpring
                    ? '#ff73e8'
                    : colors[2];

        ctx.shadowBlur = platform.flash > 0 ? 22 : 13;

        ctx.strokeStyle =
            isCrumble
                ? '#d75bf1'
                : isSpring
                    ? '#ff73e8'
                    : colors[2];

        ctx.lineWidth = isMoving ? 3 : 2;

        ctx.strokeRect(x + 1, y + 1, w - 2, h + 18);

        ctx.restore();

        // Neon top rail.
        ctx.save();

        ctx.shadowColor = isCrumble ? '#ff5bd5' : colors[2];
        ctx.shadowBlur = 16;

        ctx.fillStyle = isCrumble ? '#ff74e0' : colors[2];

        ctx.fillRect(x, y, w, 4);

        ctx.restore();

        // Diagonal inner hatch marks.
        ctx.save();

        ctx.beginPath();

        ctx.rect(
            x + 3,
            y + 7,
            w - 6,
            h + 10
        );

        ctx.clip();

        ctx.strokeStyle = 'rgba(71, 139, 181, 0.16)';
        ctx.lineWidth = 1;

        for (
            let sx = x - h;
            sx < x + w + h;
            sx += 19
        ) {
            ctx.beginPath();

            ctx.moveTo(sx, y + h + 14);
            ctx.lineTo(sx + h + 12, y + 7);

            ctx.stroke();
        }

        ctx.restore();

        // Corner bolts and side panels.
        ctx.fillStyle = '#1e3450';

        for (const bx of [x + 8, x + w - 14]) {
            ctx.beginPath();
            ctx.arc(bx, y + 11, 3.3, 0, Math.PI * 2);
            ctx.fill();

            ctx.strokeStyle = `${colors[2]}99`;
            ctx.lineWidth = 1;

            ctx.stroke();
        }

        if (isCrumble) {
            const warning = platform.triggerTime > 0;

            ctx.strokeStyle = warning ? '#ff8bde' : '#9867b7';
            ctx.lineWidth = 1.6;

            ctx.beginPath();

            ctx.moveTo(x + w * 0.3, y + 7);
            ctx.lineTo(x + w * 0.38, y + 15);
            ctx.lineTo(x + w * 0.33, y + 22);

            ctx.moveTo(x + w * 0.64, y + 6);
            ctx.lineTo(x + w * 0.59, y + 14);
            ctx.lineTo(x + w * 0.68, y + 20);

            ctx.stroke();
        }

        if (isConveyor) {
            const offset = mod(
                state.levelTime *
                70 *
                Math.sign(platform.options.beltSpeed ?? 1),
                34
            );

            ctx.fillStyle = `${colors[2]}99`;

            for (
                let sx = x + offset - 30;
                sx < x + w;
                sx += 34
            ) {
                ctx.beginPath();

                ctx.moveTo(sx, y + 12);
                ctx.lineTo(sx + 12, y + 17);
                ctx.lineTo(sx, y + 22);

                ctx.closePath();
                ctx.fill();
            }
        }

        if (isSpring) {
            ctx.strokeStyle = '#ff83ec';
            ctx.lineWidth = 3;

            ctx.beginPath();

            ctx.moveTo(x + w / 2 - 19, y);
            ctx.lineTo(x + w / 2 - 12, y - 11);
            ctx.lineTo(x + w / 2 - 4, y);
            ctx.lineTo(x + w / 2 + 4, y - 11);
            ctx.lineTo(x + w / 2 + 12, y);

            ctx.stroke();
        }

        ctx.globalAlpha = 1;
    }

    /* ------------------------------------------------------------------------
       16. HAZARD RENDERING
       ------------------------------------------------------------------------ */

    function drawSpikes(spike) {
        const x = spike.x - state.cameraX;

        if (
            x + spike.w < -20 ||
            x > VIEW.width + 20
        ) {
            return;
        }

        const colors = currentLevel().colors;

        const count = Math.max(2, Math.floor(spike.w / 25));
        const unit = spike.w / count;

        ctx.save();

        ctx.shadowColor = '#ff47d7';
        ctx.shadowBlur = 18;

        ctx.fillStyle = '#fa4bd6';
        ctx.strokeStyle = '#ffc0f4';
        ctx.lineWidth = 1.4;

        for (let i = 0; i < count; i++) {
            const sx = x + i * unit;

            ctx.beginPath();

            ctx.moveTo(sx, spike.y + spike.h);
            ctx.lineTo(sx + unit * 0.5, spike.y + 1);
            ctx.lineTo(sx + unit, spike.y + spike.h);

            ctx.closePath();

            ctx.fill();
            ctx.stroke();
        }

        ctx.shadowBlur = 0;

        ctx.fillStyle = `${colors[3]}88`;

        ctx.fillRect(
            x,
            spike.y + spike.h - 2,
            spike.w,
            3
        );

        ctx.restore();
    }

    function drawSaw(x, y, radius, color, rotation = 0) {
        ctx.save();

        ctx.translate(x, y);
        ctx.rotate(rotation);

        ctx.shadowColor = color;
        ctx.shadowBlur = 20;

        ctx.fillStyle = color;
        ctx.strokeStyle = '#ffe4ff';
        ctx.lineWidth = 1.4;

        const teeth = 12;

        ctx.beginPath();

        for (let i = 0; i < teeth * 2; i++) {
            const angle =
                (i / (teeth * 2)) * Math.PI * 2;

            const r =
                i % 2 === 0
                    ? radius * 1.23
                    : radius * 0.88;

            const px = Math.cos(angle) * r;
            const py = Math.sin(angle) * r;

            if (i === 0) {
                ctx.moveTo(px, py);
            } else {
                ctx.lineTo(px, py);
            }
        }

        ctx.closePath();

        ctx.fill();
        ctx.stroke();

        ctx.shadowBlur = 0;

        ctx.fillStyle = '#101629';

        ctx.beginPath();
        ctx.arc(0, 0, radius * 0.46, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2;

        ctx.beginPath();
        ctx.arc(0, 0, radius * 0.2, 0, Math.PI * 2);
        ctx.stroke();

        ctx.restore();
    }

    function drawHazard(hazard) {
        const colors = currentLevel().colors;

        const screenX = hazard.x - state.cameraX;
        const o = hazard.options;

        if (
            hazard.type !== 'pendulum' &&
            (screenX < -300 || screenX > VIEW.width + 300)
        ) {
            return;
        }

        switch (hazard.type) {

            case 'saw':
                drawSaw(
                    screenX,
                    hazard.y,
                    hazard.radius,
                    '#ff52d6',
                    state.levelTime * 2.7
                );
                break;

            case 'orb': {
                ctx.save();

                ctx.shadowColor = colors[3];
                ctx.shadowBlur = 25;

                const orb = ctx.createRadialGradient(
                    screenX - 7,
                    hazard.y - 8,
                    2,
                    screenX,
                    hazard.y,
                    hazard.radius * 1.3
                );

                orb.addColorStop(0, '#ffffff');
                orb.addColorStop(0.25, colors[3]);
                orb.addColorStop(1, `${colors[3]}00`);

                ctx.fillStyle = orb;

                ctx.beginPath();
                ctx.arc(
                    screenX,
                    hazard.y,
                    hazard.radius * 1.3,
                    0,
                    Math.PI * 2
                );

                ctx.fill();

                ctx.restore();

                break;
            }

            case 'drone': {
                ctx.save();

                ctx.translate(screenX, hazard.y);

                ctx.shadowColor = colors[2];
                ctx.shadowBlur = 19;

                ctx.fillStyle = '#101a32';
                ctx.strokeStyle = colors[2];
                ctx.lineWidth = 2.5;

                roundedRect(
                    ctx,
                    -hazard.radius * 1.2,
                    -hazard.radius * 0.75,
                    hazard.radius * 2.4,
                    hazard.radius * 1.5,
                    8
                );

                ctx.fill();
                ctx.stroke();

                ctx.fillStyle = '#ffffff';

                ctx.fillRect(-7, -3, 5, 5);
                ctx.fillRect(3, -3, 5, 5);

                ctx.fillStyle = colors[3];

                ctx.fillRect(-hazard.radius - 5, -3, 6, 6);
                ctx.fillRect(hazard.radius - 1, -3, 6, 6);

                ctx.restore();

                break;
            }

            case 'laser': {
                const orientation = o.orientation ?? 'v';
                const length = o.length ?? 170;

                ctx.save();

                if (hazard.active) {
                    ctx.shadowColor = colors[2];
                    ctx.shadowBlur = 24;

                    ctx.fillStyle = colors[2];

                    if (orientation === 'h') {
                        ctx.fillRect(
                            screenX,
                            hazard.y - 3,
                            length,
                            6
                        );

                        ctx.fillStyle = '#ffffff';

                        ctx.fillRect(
                            screenX,
                            hazard.y - 1,
                            length,
                            2
                        );

                    } else {
                        ctx.fillRect(
                            screenX - 3,
                            hazard.y,
                            6,
                            length
                        );

                        ctx.fillStyle = '#ffffff';

                        ctx.fillRect(
                            screenX - 1,
                            hazard.y,
                            2,
                            length
                        );
                    }

                } else {
                    ctx.shadowBlur = 0;

                    ctx.strokeStyle =
                        hazard.warning
                            ? '#ffffff'
                            : `${colors[2]}66`;

                    ctx.lineWidth = hazard.warning ? 3 : 2;

                    ctx.setLineDash([8, 8]);

                    ctx.beginPath();

                    if (orientation === 'h') {
                        ctx.moveTo(screenX, hazard.y);
                        ctx.lineTo(screenX + length, hazard.y);
                    } else {
                        ctx.moveTo(screenX, hazard.y);
                        ctx.lineTo(screenX, hazard.y + length);
                    }

                    ctx.stroke();

                    ctx.setLineDash([]);
                }

                // Laser emitters.
                ctx.shadowColor = colors[2];
                ctx.shadowBlur = 12;

                ctx.fillStyle = '#12223a';
                ctx.strokeStyle = colors[2];
                ctx.lineWidth = 2;

                if (orientation === 'h') {
                    ctx.fillRect(screenX - 7, hazard.y - 11, 14, 22);
                    ctx.strokeRect(screenX - 7, hazard.y - 11, 14, 22);

                    ctx.fillRect(
                        screenX + length - 7,
                        hazard.y - 11,
                        14,
                        22
                    );

                    ctx.strokeRect(
                        screenX + length - 7,
                        hazard.y - 11,
                        14,
                        22
                    );

                } else {
                    ctx.fillRect(screenX - 11, hazard.y - 7, 22, 14);
                    ctx.strokeRect(screenX - 11, hazard.y - 7, 22, 14);

                    ctx.fillRect(
                        screenX - 11,
                        hazard.y + length - 7,
                        22,
                        14
                    );

                    ctx.strokeRect(
                        screenX - 11,
                        hazard.y + length - 7,
                        22,
                        14
                    );
                }

                ctx.restore();

                break;
            }

            case 'crusher': {
                const x = screenX;
                const w = hazard.w;
                const y = hazard.y;
                const h = hazard.h;

                ctx.save();

                ctx.shadowColor = '#ff4e9e';
                ctx.shadowBlur = 15;

                ctx.fillStyle = '#151426';
                ctx.strokeStyle = '#ff5dbd';
                ctx.lineWidth = 3;

                ctx.fillRect(x, y, w, h);
                ctx.strokeRect(x, y, w, h);

                ctx.fillStyle = '#ff75cf';

                for (let i = 0; i < Math.floor(w / 20); i++) {
                    ctx.beginPath();

                    ctx.moveTo(x + i * 20 + 3, y + h);
                    ctx.lineTo(x + i * 20 + 10, y + h + 17);
                    ctx.lineTo(x + i * 20 + 17, y + h);

                    ctx.closePath();
                    ctx.fill();
                }

                ctx.shadowBlur = 0;

                ctx.strokeStyle = 'rgba(255,255,255,0.22)';
                ctx.lineWidth = 2;

                for (
                    let sx = x + 12;
                    sx < x + w - 8;
                    sx += 22
                ) {
                    ctx.beginPath();

                    ctx.moveTo(sx, y + 12);
                    ctx.lineTo(sx + 10, y + h - 13);

                    ctx.stroke();
                }

                ctx.restore();

                break;
            }

            case 'pendulum': {
                const px = hazard.baseX - state.cameraX;
                const py = hazard.baseY;

                const bx = hazard.bobX - state.cameraX;
                const by = hazard.bobY;

                ctx.save();

                ctx.strokeStyle = 'rgba(125, 145, 190, 0.72)';
                ctx.lineWidth = 7;

                ctx.beginPath();

                ctx.moveTo(px, py);
                ctx.lineTo(bx, by);

                ctx.stroke();

                ctx.strokeStyle = 'rgba(220,230,255,0.28)';
                ctx.lineWidth = 2;

                ctx.stroke();

                ctx.fillStyle = '#202943';
                ctx.strokeStyle = colors[3];

                ctx.lineWidth = 3;

                ctx.shadowColor = colors[3];
                ctx.shadowBlur = 18;

                ctx.beginPath();
                ctx.arc(
                    bx,
                    by,
                    hazard.radius + 5,
                    0,
                    Math.PI * 2
                );

                ctx.fill();
                ctx.stroke();

                ctx.restore();

                drawSaw(
                    bx,
                    by,
                    hazard.radius,
                    '#ff56d9',
                    state.levelTime * 2.4
                );

                break;
            }

            case 'falling': {
                const x = screenX;
                const y = hazard.y;
                const w = hazard.w;
                const h = hazard.h;

                ctx.save();

                if (hazard.fallingState === 'warning') {
                    ctx.globalAlpha =
                        0.55 + 0.4 * Math.sin(state.elapsed * 24);

                    ctx.strokeStyle = '#ff526e';
                    ctx.lineWidth = 3;

                    ctx.setLineDash([7, 6]);

                    ctx.strokeRect(
                        x - 7,
                        8,
                        w + 14,
                        620
                    );

                    ctx.setLineDash([]);
                }

                ctx.shadowColor = '#ff805a';
                ctx.shadowBlur = 14;

                ctx.fillStyle = '#251b28';
                ctx.strokeStyle = '#ff946b';
                ctx.lineWidth = 3;

                ctx.fillRect(x, y, w, h);
                ctx.strokeRect(x, y, w, h);

                ctx.fillStyle = '#ffb27c';

                ctx.fillRect(
                    x + 9,
                    y + 9,
                    w - 18,
                    5
                );

                ctx.restore();

                break;
            }

            default:
                break;
        }
    }

    /* ------------------------------------------------------------------------
       17. EXIT PORTAL
       ------------------------------------------------------------------------ */

    function drawPortal() {
        const portal = state.goal;

        const x =
            portal.x -
            state.cameraX +
            portal.w / 2;

        const y = portal.y + portal.h / 2;

        const phase = state.elapsed;
        const colors = currentLevel().colors;

        ctx.save();

        ctx.translate(x, y);

        const pulse =
            1 + Math.sin(phase * 3.2) * 0.045;

        ctx.scale(pulse, 1);

        ctx.shadowColor = colors[2];
        ctx.shadowBlur = 35;

        ctx.strokeStyle = colors[2];
        ctx.lineWidth = 5;

        ctx.beginPath();

        ctx.ellipse(
            0,
            0,
            27,
            49,
            0,
            0,
            Math.PI * 2
        );

        ctx.stroke();

        ctx.shadowColor = colors[3];
        ctx.shadowBlur = 25;

        ctx.strokeStyle = colors[3];
        ctx.lineWidth = 2;

        ctx.beginPath();

        ctx.ellipse(
            0,
            0,
            18 + Math.sin(phase * 4) * 3,
            40,
            0,
            0,
            Math.PI * 2
        );

        ctx.stroke();

        const portalFill = ctx.createRadialGradient(
            0,
            0,
            2,
            0,
            0,
            42
        );

        portalFill.addColorStop(0, `${colors[2]}55`);
        portalFill.addColorStop(1, `${colors[3]}00`);

        ctx.fillStyle = portalFill;

        ctx.beginPath();

        ctx.ellipse(
            0,
            0,
            24,
            45,
            0,
            0,
            Math.PI * 2
        );

        ctx.fill();

        ctx.restore();

        ctx.save();

        ctx.fillStyle = '#d9faff';
        ctx.font = '800 12px monospace';
        ctx.textAlign = 'center';

        ctx.shadowColor = colors[2];
        ctx.shadowBlur = 12;

        ctx.fillText('EXIT', x, portal.y - 15);

        ctx.restore();
    }

    /* ------------------------------------------------------------------------
       18. HUMAN CHARACTER — PROCEDURAL RUN / JUMP / FALL ANIMATION
       ------------------------------------------------------------------------ */

    function drawLimb(
        x1, y1,
        x2, y2,
        x3, y3,
        color,
        width,
        glow
    ) {
        ctx.save();

        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';

        ctx.strokeStyle = color;
        ctx.lineWidth = width;

        ctx.shadowColor = glow;
        ctx.shadowBlur = 12;

        ctx.beginPath();

        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.lineTo(x3, y3);

        ctx.stroke();

        ctx.shadowBlur = 0;

        ctx.fillStyle = '#eaffff';

        ctx.beginPath();
        ctx.arc(x2, y2, width * 0.24, 0, Math.PI * 2);
        ctx.fill();

        ctx.restore();
    }

    function drawPlayer() {
        const screenX =
            player.x -
            state.cameraX +
            player.w / 2;

        const bottom = player.y + player.h;

        const moving =
            Math.abs(player.vx) > 28 &&
            player.grounded;

        const phase = player.runPhase;

        const stride = moving
            ? Math.sin(phase)
            : Math.sin(state.elapsed * 2.2) * 0.06;

        const counter = Math.sin(phase + Math.PI);

        const airborne = !player.grounded;

        const rising =
            airborne && player.vy < -80;

        const falling =
            airborne && player.vy > 150;

        const squash =
            player.landSquash > 0
                ? Math.sin(
                    (player.landSquash / 0.16) * Math.PI
                )
                : 0;

        const bob = moving
            ? Math.abs(Math.sin(phase * 2)) * 2.5
            : Math.sin(state.elapsed * 2.1) * 1.0;

        const lean = moving
            ? clamp(player.vx / PHYSICS.maxSpeed, -1, 1) * 0.12
            : 0;

        ctx.save();

        ctx.translate(screenX, bottom - bob);
        ctx.scale(player.facing, 1);
        ctx.rotate(lean);

        ctx.scale(
            1 + squash * 0.08,
            1 - squash * 0.12
        );

        // Soft shadow under the runner.
        if (player.grounded) {
            ctx.save();

            ctx.globalAlpha = 0.35;
            ctx.fillStyle = '#020611';

            ctx.beginPath();

            ctx.ellipse(
                0,
                2,
                20 + Math.abs(player.vx) * 0.012,
                4,
                0,
                0,
                Math.PI * 2
            );

            ctx.fill();

            ctx.restore();
        }

        const glow = currentLevel().colors[2];

        const suit = '#d8fbff';
        const core = '#4eeeff';

        ctx.globalAlpha =
            state.mode === 'dying'
                ? player.deadOpacity
                : 1;

        if (
            player.invulnerable > 0 &&
            Math.floor(state.elapsed * 18) % 2 === 0
        ) {
            ctx.globalAlpha *= 0.58;
        }

        // Character aura.
        ctx.save();

        ctx.globalAlpha *= 0.22;

        ctx.shadowColor = glow;
        ctx.shadowBlur = 28;

        ctx.fillStyle = glow;

        ctx.beginPath();

        ctx.ellipse(
            0,
            -33,
            17,
            31,
            0,
            0,
            Math.PI * 2
        );

        ctx.fill();

        ctx.restore();

        // Body pose points. Limbs are independently animated for a human gait.
        const hipY = -19;
        const shoulderY = -39;

        const armSwing = rising
            ? -0.8
            : falling
                ? 0.85
                : moving
                    ? stride * 0.8
                    : Math.sin(state.elapsed * 2) * 0.06;

        const legSwing = rising
            ? 0.38
            : falling
                ? -0.4
                : moving
                    ? stride * 0.78
                    : Math.sin(state.elapsed * 2) * 0.035;

        // Back arm.
        const backShoulder = [-6, shoulderY];

        const backElbow = [
            -13 + armSwing * 7,
            -29 + (rising ? -5 : 0)
        ];

        const backHand = [
            -17 + armSwing * 13,
            -19 + (rising ? -12 : 0)
        ];

        drawLimb(
            ...backShoulder,
            ...backElbow,
            ...backHand,
            '#75c9e8',
            5.2,
            glow
        );

        // Legs with animated knee bend and foot swing.
        const leftHip = [-4, hipY];

        const leftKnee = [
            -7 + legSwing * 11,
            -9 - Math.max(0, legSwing) * 7 + (falling ? 5 : 0)
        ];

        const leftFoot = [
            -10 + legSwing * 19,
            -1 - Math.max(0, legSwing) * 9 + (rising ? -6 : 0)
        ];

        const rightHip = [4, hipY];

        const rightKnee = [
            7 - legSwing * 11,
            -10 - Math.max(0, -legSwing) * 7 + (falling ? 3 : 0)
        ];

        const rightFoot = [
            10 - legSwing * 19,
            -1 - Math.max(0, -legSwing) * 9 + (rising ? -5 : 0)
        ];

        drawLimb(
            ...leftHip,
            ...leftKnee,
            ...leftFoot,
            '#c4f6ff',
            6.5,
            glow
        );

        drawLimb(
            ...rightHip,
            ...rightKnee,
            ...rightFoot,
            '#f2fdff',
            6.5,
            glow
        );

        // Shoes.
        ctx.fillStyle = '#142c47';
        ctx.strokeStyle = core;
        ctx.lineWidth = 2;

        roundedRect(
            ctx,
            leftFoot[0] - 5,
            leftFoot[1] - 2,
            14,
            6,
            3
        );

        ctx.fill();
        ctx.stroke();

        roundedRect(
            ctx,
            rightFoot[0] - 5,
            rightFoot[1] - 2,
            14,
            6,
            3
        );

        ctx.fill();
        ctx.stroke();

        // Torso: athletic, slightly angled body.
        ctx.save();

        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';

        ctx.shadowColor = glow;
        ctx.shadowBlur = 14;

        ctx.fillStyle = '#10253b';
        ctx.strokeStyle = suit;
        ctx.lineWidth = 3.1;

        ctx.beginPath();

        ctx.moveTo(-8, -40);
        ctx.quadraticCurveTo(-12, -31, -7, hipY);
        ctx.quadraticCurveTo(0, -14, 8, hipY);
        ctx.quadraticCurveTo(12, -31, 8, -40);

        ctx.closePath();

        ctx.fill();
        ctx.stroke();

        ctx.shadowBlur = 0;

        ctx.strokeStyle = core;
        ctx.lineWidth = 2;

        ctx.beginPath();

        ctx.moveTo(0, -37);
        ctx.lineTo(0, -22);

        ctx.stroke();

        ctx.restore();

        // Chest light.
        ctx.save();

        ctx.shadowColor = glow;
        ctx.shadowBlur = 13;

        ctx.fillStyle = '#ffffff';

        ctx.beginPath();
        ctx.arc(0, -31, 2.2, 0, Math.PI * 2);
        ctx.fill();

        ctx.restore();

        // Front arm. Arms lift during a jump and extend while falling.
        const frontShoulder = [7, shoulderY];

        const frontElbow = [
            13 + armSwing * 8 + (rising ? -8 : 0),
            -29 + (falling ? -5 : 0)
        ];

        const frontHand = [
            18 + armSwing * 12 + (
                rising ? -12 : falling ? -12 : 0
            ),
            -20 + (
                rising ? -9 : falling ? -8 : 0
            )
        ];

        drawLimb(
            ...frontShoulder,
            ...frontElbow,
            ...frontHand,
            suit,
            5.7,
            glow
        );

        // Neck + helmeted head.
        ctx.strokeStyle = suit;
        ctx.lineWidth = 4;

        ctx.beginPath();

        ctx.moveTo(0, -40);
        ctx.lineTo(0, -45);

        ctx.stroke();

        ctx.save();

        ctx.shadowColor = glow;
        ctx.shadowBlur = 17;

        ctx.fillStyle = '#e8fcff';
        ctx.strokeStyle = '#72edff';
        ctx.lineWidth = 2.5;

        ctx.beginPath();

        ctx.arc(
            0,
            -54,
            9.5,
            0,
            Math.PI * 2
        );

        ctx.fill();
        ctx.stroke();

        ctx.shadowBlur = 0;

        ctx.fillStyle = '#142b48';

        roundedRect(
            ctx,
            -7.2,
            -57,
            14.5,
            6.5,
            3
        );

        ctx.fill();

        ctx.fillStyle = '#ffffff';
        ctx.fillRect(1, -55, 3, 2);

        ctx.restore();

        // Small movement streaks add speed to sprinting.
        if (moving && Math.abs(player.vx) > 200) {
            ctx.save();

            ctx.globalAlpha = 0.35;
            ctx.strokeStyle = glow;
            ctx.lineWidth = 2;

            for (let i = 0; i < 3; i++) {
                const offset = 15 + i * 6;

                ctx.beginPath();

                ctx.moveTo(
                    -offset,
                    -26 - i * 5
                );

                ctx.lineTo(
                    -offset - 9,
                    -26 - i * 5
                );

                ctx.stroke();
            }

            ctx.restore();
        }

        ctx.restore();
    }

    /* ------------------------------------------------------------------------
       19. HUD / PARTICLES / SCREEN EFFECTS
       ------------------------------------------------------------------------ */

    function drawParticles() {
        for (const particle of state.particles) {
            const alpha = clamp(
                particle.life / particle.maxLife,
                0,
                1
            );

            const x = particle.x - state.cameraX;

            if (
                x < -30 ||
                x > VIEW.width + 30
            ) {
                continue;
            }

            ctx.globalAlpha = alpha;

            ctx.fillStyle = particle.color;
            ctx.shadowColor = particle.color;
            ctx.shadowBlur = particle.size * 3;

            ctx.fillRect(
                x,
                particle.y,
                particle.size,
                particle.size
            );
        }

        ctx.globalAlpha = 1;
        ctx.shadowBlur = 0;
    }

    function drawVignette() {
        const gradient = ctx.createRadialGradient(
            VIEW.width / 2,
            VIEW.height / 2,
            VIEW.height * 0.28,

            VIEW.width / 2,
            VIEW.height / 2,
            VIEW.width * 0.72
        );

        gradient.addColorStop(0, 'rgba(0,0,0,0)');
        gradient.addColorStop(1, 'rgba(0,0,0,0.48)');

        ctx.fillStyle = gradient;

        ctx.fillRect(
            0,
            0,
            VIEW.width,
            VIEW.height
        );
    }

    function drawWorldLabels() {
        const labelX = player.x - state.cameraX + 8;

        if (
            state.levelIndex === 0 &&
            player.x < 460
        ) {
            ctx.save();

            ctx.globalAlpha =
                0.7 + Math.sin(state.elapsed * 3) * 0.15;

            ctx.fillStyle = '#b8d7ef';
            ctx.font = '700 12px monospace';

            ctx.fillText(
                'MOVE  →',
                labelX,
                player.y - 30
            );

            ctx.restore();
        }
    }

    function render() {
        ctx.save();

        if (state.shakeTime > 0) {
            const intensity =
                state.shakePower *
                (state.shakeTime / 0.4);

            ctx.translate(
                (Math.random() - 0.5) * intensity,
                (Math.random() - 0.5) * intensity
            );
        }

        drawBackground();
        drawWorldPipes();

        // Static hazards first, then platforms, then foreground traps.
        for (const spike of state.spikes) {
            drawSpikes(spike);
        }

        for (const platform of state.platforms) {
            drawPlatform(platform);
        }

        for (const hazard of state.hazards) {
            drawHazard(hazard);
        }

        drawPortal();

        if (
            state.mode !== 'dying' ||
            player.deadOpacity > 0.04
        ) {
            drawPlayer();
        }

        drawParticles();
        drawWorldLabels();
        drawVignette();

        ctx.restore();
    }

    /* ------------------------------------------------------------------------
       20. INPUT — KEYBOARD + POINTER / TOUCH
       ------------------------------------------------------------------------ */

    function onKeyDown(event) {
        const key = event.key.toLowerCase();
        const code = event.code;

        if (
            [
                'arrowleft',
                'arrowright',
                'arrowup',
                ' ',
                'space'
            ].includes(key) ||
            code === 'Space'
        ) {
            event.preventDefault();
        }

        if (
            code === 'Escape' ||
            key === 'escape'
        ) {
            togglePause();
            return;
        }

        if (key === 'r') {
            if (
                state.mode === 'playing' ||
                state.mode === 'paused'
            ) {
                restartFromLevelStart();

                hideOverlay();

                showNotification('LEVEL RESTARTED');
            }

            return;
        }

        if (
            (code === 'Space' || key === ' ') &&
            !event.repeat
        ) {
            queueJump();
            return;
        }

        if (
            key === 'arrowleft' ||
            key === 'a'
        ) {
            state.keys.add('left');
        }

        if (
            key === 'arrowright' ||
            key === 'd'
        ) {
            state.keys.add('right');
        }

        if (
            state.mode === 'menu' &&
            (code === 'Enter' || key === 'enter')
        ) {
            startGame();
        }
    }

    function onKeyUp(event) {
        const key = event.key.toLowerCase();

        if (
            key === 'arrowleft' ||
            key === 'a'
        ) {
            state.keys.delete('left');
        }

        if (
            key === 'arrowright' ||
            key === 'd'
        ) {
            state.keys.delete('right');
        }
    }

    function bindTouchButton(element, action) {
        if (!element) return;

        const press = (event) => {
            event.preventDefault();

            if (state.mode !== 'playing') return;

            if (action === 'jump') {
                queueJump();
            } else {
                state.keys.add(action);
            }

            try {
                element.setPointerCapture(event.pointerId);
            } catch (error) {
                // Pointer capture may not be available on every browser.
            }
        };

        const release = (event) => {
            if (action !== 'jump') {
                state.keys.delete(action);
            }

            if (event && event.cancelable) {
                event.preventDefault();
            }
        };

        element.addEventListener(
            'pointerdown',
            press,
            { passive: false }
        );

        element.addEventListener(
            'pointerup',
            release,
            { passive: false }
        );

        element.addEventListener(
            'pointercancel',
            release,
            { passive: false }
        );

        element.addEventListener(
            'lostpointercapture',
            release,
            { passive: false }
        );

        element.addEventListener(
            'contextmenu',
            (event) => event.preventDefault()
        );
    }

    function bindEvents() {
        window.addEventListener(
            'keydown',
            onKeyDown,
            { passive: false }
        );

        window.addEventListener(
            'keyup',
            onKeyUp
        );

        window.addEventListener('blur', () => {
            state.keys.clear();
            state.jumpQueued = false;

            if (state.mode === 'playing') {
                pauseGame();
            }
        });

        document.addEventListener('visibilitychange', () => {
            state.pageVisible = !document.hidden;

            if (
                document.hidden &&
                state.mode === 'playing'
            ) {
                pauseGame();
            }

            state.lastFrame = 0;
            state.accumulator = 0;
        });

        if (UI.primary) {
            UI.primary.addEventListener('click', () => {
                if (
                    state.mode === 'menu' ||
                    state.mode === 'won'
                ) {
                    startGame();

                } else if (state.mode === 'paused') {
                    resumeGame();
                }
            });
        }

        if (UI.secondary) {
            UI.secondary.addEventListener('click', () => {
                if (state.mode === 'paused') {
                    restartFromLevelStart();

                    hideOverlay();

                    showNotification('LEVEL RESTARTED');
                }
            });
        }

        if (UI.pause) {
            UI.pause.addEventListener('click', togglePause);
        }

        if (UI.sound) {
            UI.sound.addEventListener('click', toggleSound);
        }

        if (UI.restart) {
            UI.restart.addEventListener('click', () => {
                if (
                    state.mode === 'playing' ||
                    state.mode === 'paused'
                ) {
                    restartFromLevelStart();

                    hideOverlay();

                    showNotification('LEVEL RESTARTED');
                }
            });
        }

        bindTouchButton(UI.touchLeft, 'left');
        bindTouchButton(UI.touchRight, 'right');
        bindTouchButton(UI.touchJump, 'jump');
    }

    /* ------------------------------------------------------------------------
       21. MAIN LOOP — FIXED TIMESTEP + SAFE FRAME DELTA
       ------------------------------------------------------------------------ */

    function frame(timestamp) {
        if (!state.running) return;

        if (!state.lastFrame) {
            state.lastFrame = timestamp;
        }

        const rawDelta =
            (timestamp - state.lastFrame) / 1000;

        state.lastFrame = timestamp;

        const frameDelta = clamp(
            rawDelta,
            0,
            MAX_FRAME_DELTA
        );

        if (state.pageVisible) {
            state.accumulator += frameDelta;

            let steps = 0;

            while (
                state.accumulator >= FIXED_STEP &&
                steps < 5
            ) {
                update(FIXED_STEP);

                state.accumulator -= FIXED_STEP;
                steps++;
            }

            // Drop excess accumulated time after a severe stall instead of spiraling.
            if (steps === 5) {
                state.accumulator = 0;
            }
        }

        render();

        state.rafId = window.requestAnimationFrame(frame);
    }

    /* ------------------------------------------------------------------------
       22. INITIALIZATION
       ------------------------------------------------------------------------ */

    function initialize() {
        setText(UI.totalLevels, LEVELS.length);

        if (UI.sound) {
            UI.sound.setAttribute('aria-pressed', 'true');
            UI.sound.setAttribute('aria-label', 'Mute sound');
        }

        resetLevelRuntime();

        state.mode = 'menu';

        updatePauseButton();

        setText(
            UI.status,
            'REACH THE EXIT PORTAL'
        );

        bindEvents();

        state.running = true;
        state.lastFrame = 0;

        state.rafId = window.requestAnimationFrame(frame);
    }

    initialize();

    // Expose a tiny read-only debug surface for development tools.
    // Gameplay remains fully usable without touching this object.
    window.TRAP_DEVIL_DEBUG = Object.freeze({

        get level() {
            return state.levelIndex + 1;
        },

        get totalLevels() {
            return LEVELS.length;
        },

        get deaths() {
            return state.deaths;
        },

        get mode() {
            return state.mode;
        },

        restartLevel: () => {
            if (
                state.mode === 'playing' ||
                state.mode === 'paused'
            ) {
                restartFromLevelStart();
            }
        }
    });

})();