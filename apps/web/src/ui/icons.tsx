import type { ReactNode } from 'react';

function Svg({ children }: { readonly children: ReactNode }) {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

export function SunIcon() {
  return (
    <Svg>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
    </Svg>
  );
}

export function MoonIcon() {
  return (
    <Svg>
      <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />
    </Svg>
  );
}

export function HalfIcon() {
  return (
    <Svg>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 3v18a9 9 0 0 0 0-18z" fill="currentColor" />
    </Svg>
  );
}

export function PersonIcon() {
  return (
    <Svg>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7" />
    </Svg>
  );
}

export function CloseIcon() {
  return (
    <Svg>
      <path d="M6 6l12 12M18 6L6 18" />
    </Svg>
  );
}

export function BeakerIcon() {
  return (
    <Svg>
      <path d="M9 3h6M10 3v6L4.5 19a2 2 0 0 0 1.8 3h11.4a2 2 0 0 0 1.8-3L14 9V3" />
      <path d="M7.5 15h9" />
    </Svg>
  );
}

/** 步驟狀態圖示（`home.md` §2）：用形狀區分，不只靠顏色。完成＝實心勾、下一步＝圓加箭頭、未做＝空心圓、已跳過＝圓加橫線、等待＝斜紋圓。 */
export function StepDoneIcon() {
  return (
    <Svg>
      <circle cx="12" cy="12" r="9" fill="currentColor" />
      <path d="M8 12.5l3 3 5-6" stroke="var(--color-surface)" />
    </Svg>
  );
}

export function StepNextIcon() {
  return (
    <Svg>
      <circle cx="12" cy="12" r="9" />
      <path d="M10 8l4 4-4 4" />
    </Svg>
  );
}

export function StepTodoIcon() {
  return (
    <Svg>
      <circle cx="12" cy="12" r="9" />
    </Svg>
  );
}

export function StepSkippedIcon() {
  return (
    <Svg>
      <circle cx="12" cy="12" r="9" />
      <path d="M8 12h8" />
    </Svg>
  );
}

export function StepWaitIcon() {
  return (
    <Svg>
      <circle cx="12" cy="12" r="9" />
      <path d="M7 16l9-9M5.5 11.5l6-6M12.5 18.5l6-6" />
    </Svg>
  );
}

/** 勾（收錄成功）。 */
export function CheckIcon() {
  return (
    <Svg>
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </Svg>
  );
}

/** 六角徽章＋勾（已收藏，`noon.md` §3a）。 */
export function BadgeCheckIcon() {
  return (
    <Svg>
      <path d="M12 2.5l8 4.5v10l-8 4.5-8-4.5V7z" />
      <path d="M8.5 12.2l2.5 2.5 4.5-5" />
    </Svg>
  );
}

/** 資訊圖示（查不到意思、格式提示；不是紅色）。 */
export function InfoIcon() {
  return (
    <Svg>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5M12 8v.01" />
    </Svg>
  );
}

/** 播放（跟唸列的主按鈕）。 */
export function PlayIcon() {
  return (
    <Svg>
      <path d="M7 4.5v15l12-7.5z" fill="currentColor" />
    </Svg>
  );
}

/** 停止（播放中、聆聽中的主按鈕）。 */
export function StopIcon() {
  return (
    <Svg>
      <rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" />
    </Svg>
  );
}

/** 麥克風（聆聽中）。 */
export function MicIcon() {
  return (
    <Svg>
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21" />
    </Svg>
  );
}

/** 麥克風加斜線（麥克風沒開、找不到、用不到）。 */
export function MicOffIcon() {
  return (
    <Svg>
      <path d="M9 9v2a3 3 0 0 0 5.1 2.1M15 10V6a3 3 0 0 0-5.7-1.3" />
      <path d="M5.5 11a6.5 6.5 0 0 0 10.4 5.2M18.5 11a6.4 6.4 0 0 1-.5 2.5M12 17.5V21" />
      <path d="M3 3l18 18" />
    </Svg>
  );
}

/** 喇叭（播放中）。 */
export function SpeakerIcon() {
  return (
    <Svg>
      <path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z" />
      <path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" />
    </Svg>
  );
}

export function AlertIcon() {
  return (
    <Svg>
      <path d="M12 3L2 21h20L12 3z" />
      <path d="M12 10v5M12 18v.01" />
    </Svg>
  );
}
