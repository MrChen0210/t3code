// oxlint-disable shadcn/no-raw-colors -- each upstream brand logo renders its own fixed colours.
import { useId } from "react";

import type { IconBrand } from "@t3tools/client-runtime/provider-brand";

import type { Icon } from "../Icons";

/** Official brand marks for Magpie upstream suppliers/model families, as inline SVG (no remote assets). */

/** Huawei's red petal mark (the official Huawei logo used for CodeArts), cropped to the flower. */
const CodeArtsIcon: Icon = (props) => {
  const gradientId = useId();
  return (
    <svg viewBox="9 5 54 50" fill="none" aria-hidden {...props}>
      <defs>
        <radialGradient
          id={gradientId}
          cx="49.46"
          cy="17.01"
          fx="49.46"
          fy="17.01"
          r="44.94"
          gradientTransform="translate(-6.38 -7.61) scale(.95)"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0" stopColor="#f1bca2" />
          <stop offset=".43" stopColor="#d71718" />
          <stop offset="1" stopColor="#971e23" />
        </radialGradient>
      </defs>
      <path
        fill={`url(#${gradientId})`}
        d="m58.59,20.71c.32-5.01-4.72-9.65-4.72-9.65,0,0-9.36,11.33-16.18,26.22-.04.08-.05.21.03.28.06.05.16.08.26.03,2.56-1.27,13.18-6.74,17.66-11.01,0,0,2.8-2.25,2.95-5.86Zm-11.93-11.31s-1.17-4.37-5.92-5.52c0,0-1.37-.35-2.82-.55,0,0-5.3,6.83-2.73,32.6.01.14.09.18.15.2.1.03.19,0,.25-.1,1.7-2.46,9.46-13.96,11.03-20.95,0,0,.85-3.39.03-5.68Zm-7.27,31.82c-.03.06-.05.2.05.27,1.71,1.23,6.91,4.86,9.41,5.57,0,0,4.63,1.58,8.65-5.33,0,0-13.45-.47-17.92-.62-.06,0-.15.04-.19.11Zm22.88-15.32s-15.22,8.17-23.09,13.47c-.06.04-.13.12-.09.26.02.07.09.14.19.14,2.82,0,13.48.02,13.75-.03,0,0,1.38-.05,3.08-.71,0,0,3.79-1.21,5.76-5.51,0,0,1.76-3.51.4-7.62Zm-34.13,13.47c-7.87-5.3-23.09-13.47-23.09-13.47-1.36,4.1.4,7.62.4,7.62,1.97,4.31,5.76,5.51,5.76,5.51,1.7.65,3.08.71,3.08.71.27.05,10.93.04,13.75.03.09,0,.17-.07.19-.14.04-.14-.03-.22-.09-.26Zm-.4,1.73c-4.47.16-17.92.62-17.92.62,4.02,6.91,8.65,5.33,8.65,5.33,2.5-.71,7.7-4.34,9.41-5.57.11-.08.08-.22.05-.27-.04-.07-.13-.12-.19-.11Zm-1.17-37.23c-4.75,1.15-5.92,5.52-5.92,5.52-.83,2.29.03,5.68.03,5.68,1.58,6.99,9.33,18.49,11.03,20.95.06.09.16.13.25.1.06-.02.13-.06.15-.2,2.58-25.77-2.73-32.6-2.73-32.6-1.45.2-2.82.55-2.82.55Zm-13.12,7.18s-5.05,4.64-4.72,9.65c.15,3.61,2.95,5.86,2.95,5.86,4.48,4.27,15.1,9.74,17.66,11.01.1.05.21.02.26-.03.08-.07.07-.2.03-.28C22.81,22.39,13.45,11.05,13.45,11.05Z"
      />
    </svg>
  );
};

/** Doubao's avatar: light-blue field, dark bob, red scarf. */
const DoubaoIcon: Icon = (props) => (
  <svg viewBox="0 0 24 24" fill="none" aria-hidden {...props}>
    <circle cx="12" cy="12" r="10.5" fill="#d8ebff" />
    <path
      fill="#1c1b1f"
      d="M5.6 11.4c0-4 2.8-6.6 6.4-6.6s6.4 2.6 6.4 6.6v2.2c0 .8-.5 1.2-1.2 1.2h-1V9.6c0-1.9-1.5-3.4-3.8-3.4S8.4 7.7 8.4 9.6v5.2h-1c-.7 0-1.2-.4-1.2-1.2v-2.2Z"
    />
    <ellipse cx="12" cy="11.8" rx="3.9" ry="4.5" fill="#fbe3cf" />
    <ellipse cx="10.5" cy="11.5" rx="0.55" ry="0.7" fill="#1c1b1f" />
    <ellipse cx="13.5" cy="11.5" rx="0.55" ry="0.7" fill="#1c1b1f" />
    <path
      d="M11.4 13.4c.4.35.9.35 1.3 0"
      stroke="#c9776a"
      strokeWidth="0.5"
      fill="none"
      strokeLinecap="round"
    />
    <path
      d="M7.3 16.3c1.3-.9 2.7-1.4 4.7-1.4s3.4.5 4.7 1.4l1.1 2.4c-1.7.9-3.7 1.3-5.8 1.3s-4.1-.4-5.8-1.3l1.1-2.4Z"
      fill="#c62828"
    />
  </svg>
);

/** Zhipu / GLM: the official white "Z" on black. */
const GlmIcon: Icon = (props) => (
  <svg viewBox="0 0 24 24" fill="none" aria-hidden {...props}>
    <rect x="2.5" y="2.5" width="19" height="19" rx="5" fill="#0f0f0f" />
    <path
      d="M7.7 7h8.6l-8.6 10h8.6"
      stroke="#ffffff"
      strokeWidth="2.2"
      strokeLinecap="square"
      strokeLinejoin="miter"
      fill="none"
    />
  </svg>
);

/** DeepSeek: solid blue whale, tail raised, white eye. */
const DeepSeekIcon: Icon = (props) => (
  <svg viewBox="0 0 24 24" fill="none" aria-hidden {...props}>
    <path fill="#4d6bfe" d="M18.2 6.1 22 3.6l-1 4.2 2.4 2.6-4 .3-1.2-4.6Z" />
    <path
      fill="#4d6bfe"
      d="M3.6 13.1c0-3.4 3.3-6.2 7.4-6.2 2.5 0 4.4 1 5.7 2.7 1 1.3 2 2 3.3 2 .9 0 1.7-.3 2.4-.8-.3 2-1.7 3.5-3.7 3.8l1.9 2.7-1.4.9-2.4-2.6c-.9.3-1.9.6-3 .6-4.1 0-7.5-2.5-7.5-5.1Z"
    />
    <circle cx="7.9" cy="11" r="0.9" fill="#ffffff" />
    <path
      d="M8.8 15.4c1.5 1 3.4 1.3 5 .9"
      stroke="#ffffff"
      strokeWidth="0.7"
      fill="none"
      strokeLinecap="round"
    />
  </svg>
);

/** Kimi: white geometric "K" on black with the official blue dot. */
const KimiIcon: Icon = (props) => (
  <svg viewBox="0 0 24 24" fill="none" aria-hidden {...props}>
    <rect x="2.5" y="2.5" width="19" height="19" rx="5" fill="#0b0b0b" />
    <path
      d="M8 6.6v10.8M15.8 6.6l-7.6 6.2 8 4.6"
      stroke="#ffffff"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      fill="none"
    />
    <circle cx="17.7" cy="6.5" r="1.7" fill="#3b82f6" />
  </svg>
);

/** Qwen: the official blue four-lobed mark. */
const QwenIcon: Icon = (props) => (
  <svg viewBox="0 0 24 24" fill="none" aria-hidden {...props}>
    <g fill="#2222ff">
      <rect x="9.2" y="2.4" width="5.6" height="9.4" rx="2.8" />
      <rect x="9.2" y="2.4" width="5.6" height="9.4" rx="2.8" transform="rotate(90 12 12)" />
      <rect x="9.2" y="2.4" width="5.6" height="9.4" rx="2.8" transform="rotate(180 12 12)" />
      <rect x="9.2" y="2.4" width="5.6" height="9.4" rx="2.8" transform="rotate(270 12 12)" />
    </g>
  </svg>
);

/** MiMo (Xiaomi): the orange "mi" mark. */
const MimoIcon: Icon = (props) => (
  <svg viewBox="0 0 24 24" fill="none" aria-hidden {...props}>
    <rect x="2.5" y="2.5" width="19" height="19" rx="5" fill="#ff6900" />
    <path
      fill="#ffffff"
      d="M6.3 16V9h2.1v1c.4-.7 1.1-1.1 2-1.1 1.2 0 2 .7 2.3 1.8.4-.8 1.2-1.3 2.2-1.3 1.5 0 2.4 1 2.4 2.6V16h-2.2v-3.7c0-.7-.3-1.1-.9-1.1s-1 .4-1 1.1V16H12v-3.7c0-.7-.3-1.1-.9-1.1s-1 .4-1 1.1V16H6.3Z"
    />
    <circle cx="18" cy="8.7" r="1.1" fill="#ffffff" />
    <rect x="16.9" y="10.6" width="2.2" height="5.4" fill="#ffffff" />
  </svg>
);

/** Gemini: the official four-point sparkle in Google's multi-colour blend. */
const GeminiIcon: Icon = (props) => {
  const gradientId = useId();
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden {...props}>
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#4285f4" />
          <stop offset="0.35" stopColor="#34a853" />
          <stop offset="0.7" stopColor="#fbbc04" />
          <stop offset="1" stopColor="#ea4335" />
        </linearGradient>
      </defs>
      <path
        fill={`url(#${gradientId})`}
        d="M12 2.6c.7 4.6 2.8 7 8.4 9.4-5.6 2.4-7.7 4.8-8.4 9.4-.7-4.6-2.8-7-8.4-9.4 5.6-2.4 7.7-4.8 8.4-9.4Z"
      />
    </svg>
  );
};

/** Amazon Quick: the orange smile mark (approximate; not in the required核对 set). */
const AwQuickIcon: Icon = (props) => (
  <svg viewBox="0 0 24 24" fill="none" aria-hidden {...props}>
    <rect x="2.5" y="2.5" width="19" height="19" rx="5" fill="#ff9900" />
    <path
      d="M6 15.5 9.6 8h1.6L14.8 15.5"
      stroke="#111111"
      strokeWidth="1.6"
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path
      d="M4.5 18.2c4.7 1.9 10.3 1.9 15 0"
      stroke="#111111"
      strokeWidth="1.4"
      fill="none"
      strokeLinecap="round"
    />
  </svg>
);

const BRAND_GLYPHS: Partial<Record<IconBrand, Icon>> = {
  codearts: CodeArtsIcon,
  doubao: DoubaoIcon,
  glm: GlmIcon,
  deepseek: DeepSeekIcon,
  kimi: KimiIcon,
  qwen: QwenIcon,
  mimo: MimoIcon,
  gemini: GeminiIcon,
  awsquick: AwQuickIcon,
};

export function brandGlyphFor(brand: IconBrand | null | undefined): Icon | undefined {
  return brand ? BRAND_GLYPHS[brand] : undefined;
}
