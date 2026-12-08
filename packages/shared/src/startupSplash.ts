export const startupSplashBackground = { light: "#f4f8fe", dark: "#0c1423" } as const;

export const startupSplashMarkup = `
  <div class="startup-content" lang="zh-CN">
    <div class="startup-art" aria-hidden="true">
      <div class="startup-grid"></div>
      <div class="startup-horizon"></div>
      <div class="startup-spread">
        <div class="startup-page">
          <i></i><i></i><i></i><i></i><i></i>
        </div>
        <div class="startup-page">
          <i></i><i></i><i></i><i></i><i></i>
        </div>
      </div>
      <div class="startup-sparks"><i></i><i></i><i></i><i></i><i></i></div>
      <div class="startup-origin"></div>
    </div>
    <h1>欢迎回来</h1>
    <p class="startup-subtitle">与智能同行，把想法一步步做成现实。</p>
    <div class="startup-status" role="status">
      <p>正在准备你的工作台…</p>
      <p id="boot-shell-progress" hidden></p>
    </div>
  </div>
`;

export const startupSplashCss = `
  #boot-shell {
    --startup-blue: #245ee2;
    --startup-line: #6298f0;
    --startup-light: #b4d7ff;
    --startup-ink: #162847;
    --startup-muted: #4c607d;
    --startup-paper: ${startupSplashBackground.light};
    --startup-halo: #d8e9ff;
    position: fixed;
    inset: 0;
    z-index: 100;
    isolation: isolate;
    box-sizing: border-box;
    display: grid;
    place-items: center;
    overflow: hidden;
    padding: max(16px, env(safe-area-inset-top)) 16px max(16px, env(safe-area-inset-bottom));
    background: var(--boot-background, var(--startup-paper));
    color: var(--boot-foreground, var(--startup-ink));
  }

  html.dark #boot-shell {
    --startup-blue: #8fb9ff;
    --startup-line: #5c9dff;
    --startup-light: #c3e1ff;
    --startup-ink: #eef5ff;
    --startup-muted: #a6b7d1;
    --startup-paper: ${startupSplashBackground.dark};
    --startup-halo: #182f54;
  }

  #boot-shell[data-leaving] {
    pointer-events: none;
  }

  #boot-shell::before {
    position: absolute;
    inset: 0;
    z-index: -1;
    background: radial-gradient(ellipse 420px 285px at 50% 46%, var(--startup-halo), transparent);
    content: "";
  }

  #boot-shell:has(> #boot-error)::before {
    content: none;
  }

  .startup-content {
    display: grid;
    justify-items: center;
    text-align: center;
    font-family: system-ui, "Microsoft YaHei UI", "PingFang SC", sans-serif;
  }

  .startup-art {
    position: relative;
    width: min(448px, 84vw);
    height: clamp(112px, 23vmin, 186px);
    margin-bottom: 20px;
  }

  .startup-grid, .startup-horizon, .startup-spread, .startup-sparks {
    position: absolute;
    inset: 0;
  }

  .startup-grid {
    --grid-line: color-mix(in srgb, var(--startup-line) 19%, transparent);
    background:
      linear-gradient(90deg, var(--grid-line) 1px, transparent 1px) center / 24px 24px,
      linear-gradient(var(--grid-line) 1px, transparent 1px) center / 24px 24px;
    mask-image: radial-gradient(ellipse 50% 49%, black 15%, transparent 98%);
  }

  .startup-horizon {
    top: 69%;
    bottom: auto;
    height: 1px;
    background: linear-gradient(90deg, transparent 10%, var(--startup-line), transparent 90%);
    opacity: 0.35;
  }

  .startup-spread {
    inset: 14% 11% 29%;
    display: flex;
  }

  .startup-page {
    position: relative;
    width: 50%;
    transform-origin: right bottom;
    animation: startup-unfold 1.65s cubic-bezier(0.19, 0.72, 0.28, 1) both;
  }

  .startup-page + .startup-page {
    scale: -1 1;
    transform-origin: center;
    animation-name: startup-unfold-right;
  }

  .startup-page i {
    position: absolute;
    inset: 0 0 0 2%;
    border-bottom: 1px solid var(--startup-line);
    border-radius: 0 0 0 95%;
    transform-origin: right bottom;
    transform: rotate(var(--angle, 22deg)) scale(var(--width, 1), 0.88);
    opacity: var(--alpha, 0.95);
  }

  .startup-page i:nth-child(1) {
    --angle: 29deg;
    --width: 0.93;
    --alpha: 0.8;
    border-width: 2px;
    background: linear-gradient(10deg, var(--startup-light), transparent 58%);
    mask-image: linear-gradient(90deg, transparent, black 68%);
  }

  .startup-page i:nth-child(2) { --angle: 26deg; --width: 0.89; }
  .startup-page i:nth-child(3) { --angle: 19deg; --width: 0.97; --alpha: 0.86; }
  .startup-page i:nth-child(4) { --angle: 13deg; --width: 1.02; --alpha: 0.62; }
  .startup-page i:nth-child(5) { --angle: 7deg; --width: 1.06; --alpha: 0.38; }

  .startup-sparks {
    animation: startup-sparks 2.45s ease-out both;
  }

  .startup-sparks i, .startup-origin, .startup-status p:first-child::before {
    position: absolute;
    width: 4px;
    height: 4px;
    border-radius: 50%;
    background: var(--startup-blue);
  }

  .startup-sparks i:nth-child(1) { top: 28%; left: 23%; opacity: 0.42; }
  .startup-sparks i:nth-child(2) { top: 43%; left: 12%; opacity: 0.45; }
  .startup-sparks i:nth-child(3) { top: 15%; left: 57%; opacity: 0.53; }
  .startup-sparks i:nth-child(4) { top: 37%; left: 79%; opacity: 0.72; }
  .startup-sparks i:nth-child(5) { top: 54%; left: 88%; opacity: 0.38; }

  .startup-origin {
    top: 71%;
    left: 50%;
    translate: -50% -50%;
    width: 6px;
    height: 6px;
    box-shadow: 0 0 0 4px color-mix(in srgb, var(--startup-line) 19%, transparent),
      0 0 15px 3px var(--startup-line);
  }

  .startup-content h1, .startup-content p {
    margin: 0;
  }

  .startup-content h1 {
    font-size: clamp(26px, 5vw, 44px);
    font-weight: 650;
    line-height: 1.18;
    letter-spacing: 0.075em;
  }

  .startup-content .startup-subtitle {
    margin-top: 12px;
    color: color-mix(in srgb, currentColor 76%, transparent);
    font-size: clamp(13px, 2.6vw, 16px);
    line-height: 1.65;
  }

  .startup-status {
    position: relative;
    margin-top: 30px;
    color: var(--startup-muted);
    font-size: 12px;
    line-height: 1.55;
  }

  .startup-status p:first-child {
    position: relative;
    padding-inline-start: 13px;
  }

  html[data-theme-selected="true"] .startup-status {
    color: color-mix(in srgb, var(--boot-foreground) 70%, transparent);
  }

  .startup-status p:first-child::before {
    inset-inline-start: 0;
    top: 0.6em;
    content: "";
    animation: startup-signal 2.4s ease-in-out 2;
  }

  #boot-shell-progress {
    position: absolute;
    inset-inline: -40px;
    top: calc(100% + 4px);
  }

  @keyframes startup-unfold {
    from { transform: scale(0.28, 0.62) rotate(-5deg); opacity: 0.22; }
    to { transform: none; opacity: 1; }
  }

  @keyframes startup-unfold-right {
    from { transform: translateX(36%) scale(0.28, 0.62) rotate(5deg); opacity: 0.22; }
    to { transform: none; opacity: 1; }
  }

  @keyframes startup-sparks {
    from { transform: translateY(13%) scaleX(0.62); opacity: 0; }
    to { transform: none; opacity: 1; }
  }

  @keyframes startup-signal {
    50% { opacity: 0.45; }
  }

  @media (max-height: 420px) {
    .startup-art { height: clamp(58px, 34vh, 105px); margin-bottom: 3px; }
    .startup-content .startup-subtitle { margin-top: 6px; }
    .startup-status { margin-top: 14px; }
  }

  @media (prefers-reduced-motion: reduce) {
    .startup-page, .startup-sparks, .startup-status p:first-child::before {
      animation: none;
    }
  }
`;
