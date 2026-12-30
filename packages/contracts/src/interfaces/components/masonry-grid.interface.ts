export interface IMasonryGridOptions {
  /** Tablet falls back to mobile, desktop to tablet then mobile. */
  columns?: {
    mobile: number;
    tablet?: number;
    desktop?: number;
  };
  gap?: number;
  /** Size columns from the available panel width rather than the viewport. */
  minColumnWidth?: number;
}

export interface IItemPosition {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A tile of a masonry whose columns end on one line. */
export interface EvenMasonryItem {
  aspectRatio: number;
  id: string;
  span: number;
}

export interface EvenMasonryArrangement {
  /** Item indices from the top of each column; a wide tile is in two of them. */
  columns: readonly (readonly number[])[];
  /** Largest share by which a last tile changes height. */
  crop: number;
}
