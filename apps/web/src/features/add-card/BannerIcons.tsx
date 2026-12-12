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

/** 新建：勾。 */
export function SavedIcon() {
  return (
    <Svg>
      <circle cx="12" cy="12" r="9" />
      <path d="M8 12.5l3 3 5-6" />
    </Svg>
  );
}

/** 重複收藏：六角形徽章＋勾（線條，不是錯誤）。 */
export function AlreadyIcon() {
  return (
    <Svg>
      <path d="M12 2.5l8 4.5v10l-8 4.5-8-4.5V7z" />
      <path d="M8.5 12.5l2.5 2.5 4.5-5" />
    </Svg>
  );
}

export function SpeakerIcon() {
  return (
    <Svg>
      <path d="M4 9.5v5h4l5 4v-13l-5 4z" />
      <path d="M16.5 9a4 4 0 0 1 0 6" />
    </Svg>
  );
}
