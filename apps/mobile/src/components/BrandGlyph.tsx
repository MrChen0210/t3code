// LobeHub Icons (MIT) — https://github.com/lobehub/lobe-icons. Brand trademarks belong to their owners.
import type { IconBrand } from "@t3tools/client-runtime/provider-brand";
import { BRAND_ASSETS } from "@t3tools/client-runtime/brand-assets";
import { Defs, LinearGradient, Path, Stop, Svg } from "react-native-svg";

import type { ReactElement } from "react";
import { Image } from "expo-image";

// Huawei Cloud's CodeArts Agent product mark, rasterized from its official landing page SVG.
const codeArtsAgentIcon = require("../../../../assets/codearts-agent.png");

export function mobileBrandGlyph(
  brand: IconBrand,
  size: number,
  currentColor = "#171717",
): ReactElement | null {
  if (brand === "codearts") {
    return (
      <Image
        source={codeArtsAgentIcon}
        style={{ width: size, height: size }}
        contentFit="contain"
      />
    );
  }
  if (brand === "unknown" || brand === "awsquick") {
    return (
      <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
        <Path
          d="M3 8a5 5 0 0 1 5-5h8a5 5 0 0 1 5 5v8a5 5 0 0 1-5 5H8a5 5 0 0 1-5-5V8Z"
          stroke={currentColor}
          strokeWidth={1.5}
          fill="none"
        />
        <Path
          d="M9.6 9.2a2.5 2.5 0 1 1 3.6 2.2c-.8.4-1.2.9-1.2 1.8v.4"
          stroke={currentColor}
          strokeWidth={1.5}
          strokeLinecap="round"
          fill="none"
        />
        <Path d="M11 17a1 1 0 1 0 2 0 1 1 0 0 0-2 0Z" fill={currentColor} />
      </Svg>
    );
  }
  const asset = BRAND_ASSETS[brand];
  if (asset === undefined) return null;
  return (
    <Svg width={size} height={size} viewBox={asset.viewBox} fill="none">
      {asset.gradients === undefined ? null : (
        <Defs>
          {asset.gradients.map((gradient) => (
            <LinearGradient
              key={gradient.id}
              id={`muse-${brand}-${gradient.id}`}
              x1={gradient.x1}
              y1={gradient.y1}
              x2={gradient.x2}
              y2={gradient.y2}
              gradientUnits={gradient.gradientUnits as "userSpaceOnUse" | undefined}
            >
              {gradient.stops.map((stop) => (
                <Stop
                  key={`${gradient.id}:${stop.offset}:${stop.color}`}
                  offset={stop.offset}
                  stopColor={stop.color}
                  stopOpacity={stop.opacity}
                />
              ))}
            </LinearGradient>
          ))}
        </Defs>
      )}
      {asset.shapes.map((shape) => (
        <Path
          key={`${shape.d}:${shape.fill ?? shape.gradientId ?? ""}`}
          d={shape.d}
          fill={
            shape.gradientId === undefined
              ? shape.fill === "currentColor"
                ? currentColor
                : (shape.fill ?? currentColor)
              : `url(#muse-${brand}-${shape.gradientId})`
          }
          fillRule={shape.fillRule as "evenodd" | "nonzero" | undefined}
        />
      ))}
    </Svg>
  );
}
