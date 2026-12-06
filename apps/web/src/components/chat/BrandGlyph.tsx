// LobeHub Icons (MIT) — https://github.com/lobehub/lobe-icons. Brand trademarks belong to their owners.
import { useId, type SVGProps } from "react";

import { BRAND_ASSETS } from "@t3tools/client-runtime/brand-assets";
import type { IconBrand } from "@t3tools/client-runtime/provider-brand";

import { AntigravityIcon, ClaudeAI, OpenAI, type Icon } from "../Icons";

/** A neutral mark for a Magpie upstream or model family we cannot identify. */
const UnknownIcon: Icon = (props) => (
  <svg viewBox="0 0 24 24" fill="none" aria-hidden {...props}>
    <rect
      x="3"
      y="3"
      width="18"
      height="18"
      rx="5"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
    />
    <path
      d="M9.6 9.2a2.5 2.5 0 1 1 3.6 2.2c-.8.4-1.2.9-1.2 1.8v.4"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      fill="none"
    />
    <circle cx="12" cy="17" r="1" fill="currentColor" />
  </svg>
);

function assetGlyph(brand: keyof typeof BRAND_ASSETS): Icon {
  const asset = BRAND_ASSETS[brand];
  if (asset === undefined) return UnknownIcon;
  return function BrandGlyph(props: SVGProps<SVGSVGElement>) {
    const rawId = useId().replaceAll(/[^a-zA-Z0-9_-]/gu, "");
    const prefix = `brand-${rawId}`;
    return (
      <svg viewBox={asset.viewBox} fill="none" aria-hidden {...props}>
        {asset.gradients === undefined ? null : (
          <defs>
            {asset.gradients.map((gradient) => (
              <linearGradient
                key={gradient.id}
                id={`${prefix}-${gradient.id}`}
                x1={gradient.x1}
                y1={gradient.y1}
                x2={gradient.x2}
                y2={gradient.y2}
                gradientUnits={gradient.gradientUnits as "userSpaceOnUse" | undefined}
              >
                {gradient.stops.map((stop) => (
                  <stop
                    key={`${gradient.id}:${stop.offset}:${stop.color}`}
                    offset={stop.offset}
                    stopColor={stop.color}
                    stopOpacity={stop.opacity}
                  />
                ))}
              </linearGradient>
            ))}
          </defs>
        )}
        {asset.shapes.map((shape) => (
          <path
            key={`${shape.d}:${shape.fill ?? shape.gradientId ?? ""}`}
            d={shape.d}
            fill={
              shape.gradientId === undefined
                ? (shape.fill ?? "currentColor")
                : `url(#${prefix}-${shape.gradientId})`
            }
            fillRule={shape.fillRule as "evenodd" | "nonzero" | undefined}
          />
        ))}
      </svg>
    );
  };
}

const BRAND_GLYPHS: Partial<Record<IconBrand, Icon>> = {
  // Original T3 Code model marks, reused unchanged for model rows.
  gpt: OpenAI,
  claude: ClaudeAI,
  antigravity: AntigravityIcon,
  codearts: assetGlyph("codearts"),
  doubao: assetGlyph("doubao"),
  glm: assetGlyph("glm"),
  deepseek: assetGlyph("deepseek"),
  kimi: assetGlyph("kimi"),
  qwen: assetGlyph("qwen"),
  mimo: assetGlyph("mimo"),
  minimax: assetGlyph("minimax"),
  stepfun: assetGlyph("stepfun"),
  gemini: assetGlyph("gemini"),
  // No verified official Amazon Quick mark yet: stay neutral rather than borrow AWS/Codex.
  awsquick: UnknownIcon,
  unknown: UnknownIcon,
};

export function brandGlyphFor(brand: IconBrand | null | undefined): Icon | undefined {
  return brand ? BRAND_GLYPHS[brand] : undefined;
}
