// Icons from Gravity UI (https://github.com/gravity-ui/icons, MIT License, Copyright (c) 2022 YANDEX LLC),
// copied as paths so the UI keeps no icon dependency. They are drawn on a 16px grid as filled
// shapes, so at 16px they sit on whole pixels and stay sharp.

function Icon(props: { children: any }) {
  return (
    <svg class="icon" width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
      {props.children}
    </svg>
  );
}

/** Gravity UI `layout-side-content-left`: a panel with its sidebar, for hiding and showing the file tree. */
export const SidebarIcon = () => (
  <Icon>
    <path
      fill-rule="evenodd"
      clip-rule="evenodd"
      d="M6 3.5h6A1.5 1.5 0 0 1 13.5 5v6a1.5 1.5 0 0 1-1.5 1.5H6zm-1.5 0H4A1.5 1.5 0 0 0 2.5 5v6A1.5 1.5 0 0 0 4 12.5h.5zM1 5a3 3 0 0 1 3-3h8a3 3 0 0 1 3 3v6a3 3 0 0 1-3 3H4a3 3 0 0 1-3-3z"
    />
  </Icon>
);

const ARROW_UP =
  "M8 14.75a.75.75 0 0 1-.75-.75V3.81L4.53 6.53a.75.75 0 0 1-1.06-1.06l4-4a.75.75 0 0 1 1.06 0l4 4a.75.75 0 0 1-1.06 1.06L8.75 3.81V14a.75.75 0 0 1-.75.75";

/** Gravity UI `arrow-up`. */
export const ArrowUpIcon = () => (
  <Icon>
    <path fill-rule="evenodd" clip-rule="evenodd" d={ARROW_UP} />
  </Icon>
);

/** Gravity UI `arrow-up`, turned over. */
export const ArrowDownIcon = () => (
  <Icon>
    <path fill-rule="evenodd" clip-rule="evenodd" d={ARROW_UP} transform="rotate(180 8 8)" />
  </Icon>
);
