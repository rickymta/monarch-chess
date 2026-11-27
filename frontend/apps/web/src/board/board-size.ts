/**
 * Edge length of the square board, shared by the 2D and 3D renderers and their placeholders.
 *
 * Everything else on the game page has a fixed height, so the board takes what is left of the
 * viewport: header 3.5rem, the banner stack (`--mk-banner-h`, measured by the layout), main
 * padding 1rem on top, two player bars of 3.5rem, the 2D/3D + flip row of 2rem and three 0.5rem
 * gaps (10.5rem for the board column), then at the bottom either main's 1rem padding (md and up)
 * or the 3.5rem mobile tab bar. Half a rem of slack absorbs rounding.
 *   md+:  3.5 + 1 + 10.5 + 1   + 0.5 = 16.5rem
 *   < md: 3.5 + 1 + 10.5 + 3.5 + 0.5 = 19rem
 * The width never exceeds the column (100%) and never drops below 12rem.
 */
export const BOARD_BOX =
  "room-board-box mx-auto aspect-square w-[min(100%,max(12rem,calc(100dvh_-_var(--mk-banner-h,0px)_-_19rem)))] md:w-[min(100%,max(12rem,calc(100dvh_-_var(--mk-banner-h,0px)_-_16.5rem)))]";
