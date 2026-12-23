// Ikony kreslicích nástrojů zkopírované z components/CandleKitTradeChart.tsx (stejné jako v appce).
import type React from 'react';
export type ChartCursorMode = 'cross' | 'dot' | 'arrow' | 'demonstration' | 'eraser';
interface ToolIconProps {
  size?: number;
  className?: string;
  strokeWidth?: number;
}

// Sada ikon lišty kreslení (návrh „Aurora sklo“): tah 1,5 px, zaoblené konce,
// body kreslení jako kroužky — jednotné napříč lištou, menu i oblíbenými.
const ToolSvg: React.FC<ToolIconProps & { children: React.ReactNode }> = ({ size = 20, className, strokeWidth = 1.5, children }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={strokeWidth}
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    aria-hidden="true"
  >
    {children}
  </svg>
);

export const CursorToolIcon: React.FC<ToolIconProps> = props => <ToolSvg {...props}>
  <path d="M12 3.5V9M12 15v5.5M3.5 12H9M15 12h5.5" /><circle cx="12" cy="12" r="1.1" fill="currentColor" stroke="none" />
</ToolSvg>;
export const DotCursorIcon: React.FC<ToolIconProps> = props => <ToolSvg {...props}>
  <circle cx="12" cy="12" r="2.6" fill="currentColor" stroke="none" />
</ToolSvg>;
export const ArrowCursorIcon: React.FC<ToolIconProps> = props => <ToolSvg {...props}>
  <path d="M6.5 4.5v14l3.6-3.4 2.4 5.4 2.3-1-2.4-5.3h5.1L6.5 4.5Z" />
</ToolSvg>;
export const DemonstrationCursorIcon: React.FC<ToolIconProps> = props => <ToolSvg {...props}>
  <circle cx="12" cy="12" r="7.5" opacity=".55" /><circle cx="12" cy="12" r="2.4" fill="currentColor" stroke="none" />
</ToolSvg>;
export const EraserCursorIcon: React.FC<ToolIconProps> = props => <ToolSvg {...props}>
  <path d="m4 15.5 9-9 6.5 6.5-6 6H7.5L4 15.5Z" /><path d="m9 10.5 6.5 6.5M13.5 19h6.5" />
</ToolSvg>;
export const CURSOR_MODE_ICONS: Record<ChartCursorMode, React.FC<ToolIconProps>> = {
  cross: CursorToolIcon,
  dot: DotCursorIcon,
  arrow: ArrowCursorIcon,
  demonstration: DemonstrationCursorIcon,
  eraser: EraserCursorIcon,
};
export const TrendLineToolIcon: React.FC<ToolIconProps> = props => <ToolSvg {...props}>
  <path d="M6.5 17.5 17.5 6.5" /><circle cx="5.2" cy="18.8" r="1.8" /><circle cx="18.8" cy="5.2" r="1.8" />
</ToolSvg>;
export const RayToolIcon: React.FC<ToolIconProps> = props => <ToolSvg {...props}>
  <path d="M6.5 17.5 10.7 13.3M13.3 10.7 20.5 3.5" /><circle cx="5.2" cy="18.8" r="1.8" /><circle cx="12" cy="12" r="1.8" />
</ToolSvg>;
export const ExtendedLineToolIcon: React.FC<ToolIconProps> = props => <ToolSvg {...props}>
  <path d="M3 21 7.7 16.3M10.3 13.7 13.7 10.3M16.3 7.7 21 3" /><circle cx="9" cy="15" r="1.8" /><circle cx="15" cy="9" r="1.8" />
</ToolSvg>;
export const HorizontalLineToolIcon: React.FC<ToolIconProps> = props => <ToolSvg {...props}>
  <path d="M3.5 12h6.7M13.8 12h6.7" /><circle cx="12" cy="12" r="1.8" />
</ToolSvg>;
export const HorizontalRayToolIcon: React.FC<ToolIconProps> = props => <ToolSvg {...props}>
  <path d="M7 12h13.5" /><circle cx="5.2" cy="12" r="1.8" />
</ToolSvg>;
export const VerticalLineToolIcon: React.FC<ToolIconProps> = props => <ToolSvg {...props}>
  <path d="M12 3.5v6.7M12 13.8v6.7" /><circle cx="12" cy="12" r="1.8" />
</ToolSvg>;
export const CrossLineToolIcon: React.FC<ToolIconProps> = props => <ToolSvg {...props}>
  <path d="M3.5 12h6.7M13.8 12h6.7M12 3.5v6.7M12 13.8v6.7" /><circle cx="12" cy="12" r="1.8" />
</ToolSvg>;
export const ArrowToolIcon: React.FC<ToolIconProps> = props => <ToolSvg {...props}>
  <path d="M6 18 17.5 6.5M10 6h8v8" />
</ToolSvg>;
export const TextToolIcon: React.FC<ToolIconProps> = props => <ToolSvg {...props}>
  <path d="M6 6.5h12M12 6.5V19M9.5 19h5" />
</ToolSvg>;
export const RectangleToolIcon: React.FC<ToolIconProps> = props => <ToolSvg {...props}>
  <rect x="4" y="6.5" width="16" height="11" rx="2.5" />
</ToolSvg>;
export const CircleToolIcon: React.FC<ToolIconProps> = props => <ToolSvg {...props}>
  <ellipse cx="12" cy="12" rx="8" ry="7" />
</ToolSvg>;
export const TriangleToolIcon: React.FC<ToolIconProps> = props => <ToolSvg {...props}>
  <path d="M12 5.2 20 18.5H4L12 5.2Z" />
</ToolSvg>;
export const PathToolIcon: React.FC<ToolIconProps> = props => <ToolSvg {...props}>
  <path d="m4.5 17 5-7.5 4.5 5 5.5-8" /><path d="M15.3 6.3h4.2v4.2" />
</ToolSvg>;
export const EmojiToolIcon: React.FC<ToolIconProps> = props => <ToolSvg {...props}>
  <circle cx="12" cy="12" r="8" /><path d="M8.8 14.2a4 4 0 0 0 6.4 0" /><circle cx="9.3" cy="10" r=".9" fill="currentColor" stroke="none" /><circle cx="14.7" cy="10" r=".9" fill="currentColor" stroke="none" />
</ToolSvg>;
export const ParallelChannelToolIcon: React.FC<ToolIconProps> = props => <ToolSvg {...props}>
  <path d="M4 15.5 15.5 4M8.5 20 20 8.5" /><path d="M6.25 17.75 17.75 6.25" opacity=".45" strokeDasharray="1.5 2.5" />
</ToolSvg>;
export const PriceRangeToolIcon: React.FC<ToolIconProps> = props => <ToolSvg {...props}>
  <path d="M7 4.5h10M7 19.5h10M12 7v10M9.5 9.5 12 7l2.5 2.5M9.5 14.5 12 17l2.5-2.5" />
</ToolSvg>;
export const DateRangeToolIcon: React.FC<ToolIconProps> = props => <ToolSvg {...props}>
  <path d="M4.5 7v10M19.5 7v10M7 12h10M9.5 9.5 7 12l2.5 2.5M14.5 9.5 17 12l-2.5 2.5" />
</ToolSvg>;
/** Natažený volume profil: vodorovné pruhy objemu v úseku, nejdelší (POC) uprostřed. */
export const VolumeProfileToolIcon: React.FC<ToolIconProps> = props => <ToolSvg {...props}>
  <path d="M4 4.5v15M4 7h6M4 10h10M4 13h15M4 16h8M4 19h4" />
</ToolSvg>;
export const LongPositionToolIcon: React.FC<ToolIconProps> = props => <ToolSvg {...props}>
  <path d="M5.7 5.5H21M3 18.5h18" />
  <circle cx="4.25" cy="5.5" r="1.45" />
  <path d="M10 9v5h4" />
</ToolSvg>;
export const ShortPositionToolIcon: React.FC<ToolIconProps> = props => <ToolSvg {...props}>
  <path d="M5.7 5.5H21M3 18.5h18" />
  <circle cx="4.25" cy="5.5" r="1.45" />
  <path d="M14 9h-4v2.5h4V14h-4" />
</ToolSvg>;
export const FibToolIcon: React.FC<ToolIconProps> = props => <ToolSvg {...props}>
  <path d="M4 5.5h16M4 10h16M4 14.5h16M4 19h16" opacity=".55" />
  <path d="M5 18.5 19 6" /><circle cx="5" cy="18.5" r="1.3" fill="currentColor" stroke="none" /><circle cx="19" cy="6" r="1.3" fill="currentColor" stroke="none" />
</ToolSvg>;
export const FibExtensionToolIcon: React.FC<ToolIconProps> = props => <ToolSvg {...props}>
  <path d="M4 5.5h16M4 12h16M4 18.5h16" opacity=".55" />
  <path d="m4.5 18 5-6 4 3 6-10" />
  <circle cx="4.5" cy="18" r="1.3" fill="currentColor" stroke="none" /><circle cx="9.5" cy="12" r="1.3" fill="currentColor" stroke="none" /><circle cx="13.5" cy="15" r="1.3" fill="currentColor" stroke="none" />
</ToolSvg>;
export const MagnetToolIcon: React.FC<ToolIconProps & { strong?: boolean }> = ({ strong = false, size = 20, className }) => (
  <ToolSvg size={size} className={className}>
    <path d="M6.5 5h3.2v6.5a2.3 2.3 0 0 0 4.6 0V5h3.2v6.5a5.5 5.5 0 0 1-11 0V5Z" />
    <path d="M6.5 8.5h3.2M14.3 8.5h3.2" />
    {strong && <path d="M8.1 1.6v1.5M15.9 1.6v1.5" />}
  </ToolSvg>
);
export const KeepDrawingToolIcon: React.FC<ToolIconProps> = ({ size = 20, className }) => (
  <ToolSvg size={size} className={className}>
    <path d="m4.6 15.4-.7 3.2 3.2-.7L16 9l-2.5-2.5-8.9 8.9Z" />
    <path d="m12.2 7.8 2.5 2.5" />
    <path d="M14.2 17.4v-.9a1.9 1.9 0 0 1 3.8 0v.9M13.4 17.4h5.4v3.6h-5.4z" />
  </ToolSvg>
);

