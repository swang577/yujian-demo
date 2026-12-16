export interface OpenSport {
  id: 'fencing' | 'badminton';
  open: true;
}

export const OPEN_SPORTS: readonly OpenSport[] = [
  { id: 'fencing', open: true },
  { id: 'badminton', open: true },
];
