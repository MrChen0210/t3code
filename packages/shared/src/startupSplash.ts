import { startupSplashScript } from "./startupSplashScript.ts";

export { startupSplashScript };

export const startupSplashBackground = { light: "#000000", dark: "#000000" } as const;

export const startupSplashMarkup = `
  <div class="startup-content" lang="zh-CN">
    <canvas class="startup-ink" aria-hidden="true"></canvas>
    <h1 class="startup-title">欢迎回来</h1>
    <p class="startup-subtitle">与智能同行，把想法一步步做成现实。</p>
    <div class="startup-status" role="status">
      <p class="startup-status-line"><span class="startup-status-dot" aria-hidden="true"></span><span>正在准备你的工作台…</span></p>
      <p id="boot-shell-progress" hidden></p>
    </div>
    <button class="startup-skip" type="button" aria-label="跳过启动动画">跳过</button>
    <script>${startupSplashScript}</script>
  </div>
`;

export const startupSplashCss = `
  #boot-shell {
    --startup-paper: ${startupSplashBackground.light};
    --startup-ink: #ffffff;
    --startup-muted: rgba(255, 255, 255, 0.42);
    position: fixed;
    inset: 0;
    z-index: 100;
    isolation: isolate;
    box-sizing: border-box;
    display: grid;
    place-items: center;
    overflow: hidden;
    padding: max(16px, env(safe-area-inset-top)) 16px max(16px, env(safe-area-inset-bottom));
    background: #000000;
    color: var(--startup-ink);
    font-family: "PingFang SC", "Microsoft YaHei UI", "Noto Sans SC", system-ui, sans-serif;
  }

  html.dark #boot-shell {
    --startup-paper: ${startupSplashBackground.dark};
  }

  #boot-shell:has(> #boot-error) {
    background: var(--boot-background, #ffffff);
    color: var(--boot-foreground, #262626);
  }

  #boot-shell[data-leaving] {
    pointer-events: none;
  }

  .startup-content {
    position: absolute;
    inset: 0;
    overflow: hidden;
  }

  .startup-ink {
    position: absolute;
    inset: 0;
    display: block;
    width: 100%;
    height: 100%;
    pointer-events: none;
  }

  .startup-title {
    position: absolute;
    left: 50%;
    top: 28.5%;
    transform: translateX(-50%);
    margin: 0;
    color: #ffffff;
    font-family: "STKaiti", "KaiTi", "STSong", "Songti SC", serif;
    font-size: min(15.5vw, 27vh, 190px);
    font-weight: 400;
    letter-spacing: 0.06em;
    line-height: 1;
    white-space: nowrap;
    text-shadow: 0 0 18px rgba(255, 255, 255, 0.22);
  }

  #boot-shell.startup-canvas-ready .startup-title {
    opacity: 0;
  }

  .startup-subtitle {
    position: absolute;
    left: 50%;
    top: calc(28.5% + min(15.5vw, 27vh, 190px) + 20px);
    transform: translateX(-50%);
    max-width: calc(100vw - 32px);
    margin: 0;
    color: rgba(255, 255, 255, 0.64);
    font-size: clamp(12px, 2.6vw, 16px);
    letter-spacing: 0.04em;
    line-height: 1.6;
    text-align: center;
    opacity: 0;
  }

  .startup-status {
    position: absolute;
    left: 50%;
    bottom: max(22px, 7vh);
    transform: translateX(-50%);
    margin: 0;
    color: var(--startup-muted);
    font-size: 11px;
    letter-spacing: 0.08em;
    line-height: 1.55;
    text-align: center;
    white-space: nowrap;
    opacity: 0;
  }

  .startup-status-line {
    position: relative;
    margin: 0;
    padding-inline-start: 13px;
  }

  .startup-status-dot {
    position: absolute;
    inset-inline-start: 0;
    top: 0.55em;
    width: 5px;
    height: 5px;
    border-radius: 50%;
    background: rgba(255, 255, 255, 0.75);
    box-shadow: 0 0 8px rgba(255, 255, 255, 0.55);
    animation: startup-dot 2.4s ease-in-out 2;
  }

  #boot-shell-progress {
    position: absolute;
    inset-inline: -40px;
    top: calc(100% + 4px);
    margin: 0;
    font-size: 10px;
  }

  .startup-skip {
    position: absolute;
    right: 18px;
    bottom: 14px;
    padding: 5px 12px;
    border: 1px solid rgba(255, 255, 255, 0.16);
    border-radius: 999px;
    background: rgba(0, 0, 0, 0.12);
    color: rgba(255, 255, 255, 0.52);
    font: inherit;
    font-size: 11px;
    letter-spacing: 0.14em;
    cursor: pointer;
    opacity: 0;
    pointer-events: none;
    -webkit-app-region: no-drag;
    transition:
      color 180ms ease,
      border-color 180ms ease,
      opacity 180ms ease;
  }

  .startup-skip:hover,
  .startup-skip:focus-visible {
    border-color: rgba(255, 255, 255, 0.42);
    color: rgba(255, 255, 255, 0.92);
    outline: none;
  }

  @keyframes startup-dot {
    50% {
      opacity: 0.35;
    }
  }

  @keyframes startup-fade-in {
    from {
      opacity: 0;
    }
    to {
      opacity: 1;
    }
  }

  @media (max-height: 420px) {
    .startup-subtitle {
      font-size: 12px;
    }

    .startup-status {
      bottom: 14px;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .startup-content {
      animation: startup-fade-in 480ms ease both;
    }

    .startup-skip,
    .startup-status-dot {
      animation: none;
    }

    .startup-skip {
      display: none;
    }
  }
`;
