export interface TableOrganizationCellProps {
  /** Where the cell goes on click; omitted, the cell is not a link. */
  href?: string;
  /** Organization logo; the tile falls back to initials of the name. */
  logo?: string | null;
  /** Accessible name of the link, translated by the caller. */
  linkLabel?: string;
  /** Organization name. */
  name?: string | null;
  /** The id shown in place of a name the record does not have. */
  fallback: string;
}
