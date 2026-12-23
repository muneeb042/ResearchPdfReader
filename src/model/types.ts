/**
 * Domain model. All geometry is stored in *page space*: PDF points measured from the
 * top-left corner of an anchor page. Coordinates may lie outside the page (that is what
 * margin notes are), so items keep their place next to a page in every layout.
 */

export type Id = string;
export type LayoutMode = 'single' | 'double' | 'continuous';

export interface Size { w: number; h: number }
export interface Point { x: number; y: number }
export interface Rect { x: number; y: number; w: number; h: number }
export interface PagePoint extends Point { page: number }
export interface PageRect extends Rect { page: number }

export type NoteKind = 'note' | 'observation' | 'question' | 'criticism' | 'limitation' | 'idea';
export type MarkupKind = 'highlight' | 'underline' | 'strike';
export type ShapeKind = 'rect' | 'ellipse' | 'line' | 'arrow';

interface AnnotationBase {
  id: Id;
  workspaceId: Id;
  /** Page whose top-left corner is the origin of this item's coordinates. */
  page: number;
  color: string;
  opacity: number;
  /** Paint order; larger is on top. */
  z: number;
  createdAt: number;
  updatedAt: number;
}

export interface InkAnnotation extends AnnotationBase {
  type: 'ink';
  /** Flat x, y, pressure triples. */
  points: number[];
  width: number;
  /** Highlighter pen: painted under the ink, multiplied with the page. */
  marker: boolean;
  /** False for mouse and touch input, where pressure is simulated from speed. */
  pressure: boolean;
}

export interface MarkupAnnotation extends AnnotationBase {
  type: 'markup';
  kind: MarkupKind;
  quads: PageRect[];
  text: string;
  comment: string;
}

export interface ShapeAnnotation extends AnnotationBase, Rect {
  type: 'shape';
  kind: 'rect' | 'ellipse';
  width: number;
  fill: boolean;
}

/** An end of a line. `bind` ties it to another item, so moving that item moves the end. */
export interface LineEnd extends PagePoint { bind?: Id }

export interface LineAnnotation extends AnnotationBase {
  type: 'line';
  kind: 'line' | 'arrow';
  from: LineEnd;
  to: LineEnd;
  width: number;
}

export interface NoteAnchor extends PagePoint {
  /** The highlight this note is attached to, if any. */
  annotationId?: Id;
  quote?: string;
}

export interface NoteAnnotation extends AnnotationBase, Rect {
  type: 'note';
  kind: NoteKind;
  text: string;
  anchor?: NoteAnchor;
}

export interface TextAnnotation extends AnnotationBase, Rect {
  type: 'text';
  text: string;
  size: number;
}

export interface MathAnnotation extends AnnotationBase, Rect {
  type: 'math';
  latex: string;
  size: number;
}

/** A picture. Its bytes are stored once, however many copies are on the canvas. */
export interface ImageAnnotation extends AnnotationBase, Rect {
  type: 'image';
  asset: Id;
  name: string;
}

export type Annotation =
  | InkAnnotation
  | MarkupAnnotation
  | ShapeAnnotation
  | LineAnnotation
  | NoteAnnotation
  | TextAnnotation
  | MathAnnotation
  | ImageAnnotation;

export type BoxAnnotation = ShapeAnnotation | NoteAnnotation | TextAnnotation | MathAnnotation | ImageAnnotation;

export type PaperStatus = 'unread' | 'reading' | 'finished';

export interface Paper {
  id: Id;
  title: string;
  authors: string[];
  year: number | null;
  doi: string;
  source: string;
  keywords: string[];
  fileName: string;
  fileSize: number;
  fileHash: string;
  pages: Size[];
  folderId: Id | null;
  collectionIds: Id[];
  addedAt: number;
  openedAt: number | null;
  status: PaperStatus;
  currentPage: number;
  /** Pages that stayed in view long enough to count as read. */
  readPages: number[];
  thumbnail: string;
  /** Set while the paper is in the trash. */
  deletedAt: number | null;
  activeWorkspaceId: Id | null;
}

export interface Folder { id: Id; name: string; parentId: Id | null; createdAt: number }
export interface Collection { id: Id; name: string; createdAt: number }

/** Viewport remembered relative to a page so it survives window resizes and layout changes. */
export interface SavedView { page: number; x: number; y: number; zoom: number }

/** Where an added PDF sits, seen from the paper. */
export type Placement = 'right' | 'left' | 'below';

/** A PDF added to a paper's canvas. Its id is also that of its stored file. */
export interface AddedPdf {
  id: Id;
  title: string;
  /** Index of its first page. Indices run on after the paper's own pages and are never reused. */
  start: number;
  pages: Size[];
  place: Placement;
  /** How far it was dragged from its place, for each view on its own. */
  by?: Partial<Record<LayoutMode, Point>>;
}

export interface Workspace {
  id: Id;
  paperId: Id;
  name: string;
  layout: LayoutMode;
  view: SavedView | null;
  page: number;
  /** Extra room between spread pages, fixed when two-page view was chosen so nothing shifts on reopening. */
  gutters?: [number, number][];
  /** Pages taken off this canvas, by index. The PDF and what was written on them are kept. */
  removedPages?: number[];
  /** Other PDFs on this canvas, in the order they were added. */
  added?: AddedPdf[];
  /** First page index no PDF has used yet. */
  nextPage?: number;
  /** The page last looked at in each PDF, for single-page view. */
  seen?: number[];
  createdAt: number;
}

/** Conversations from version 1.0. Nothing shows them now, but they are kept and backed up. */
export interface ContextItem {
  id: Id;
  kind: 'text' | 'region' | 'note';
  page: number;
  /** Text of the passage, or whatever text lies inside a captured region. */
  text: string;
  /** PNG data URL of a captured region. */
  image?: string;
  quads?: PageRect[];
}

export interface ChatMessage {
  id: Id;
  workspaceId: Id;
  role: 'user' | 'assistant';
  text: string;
  context: ContextItem[];
  withNotes: boolean;
  createdAt: number;
  model?: string;
  /** Pages the provider was given, when the paper was too long to send whole. */
  pagesSent?: number[];
  state: 'done' | 'stopped' | 'error';
  error?: string;
  /** Asked in the reader's own Claude or Gemini; the answer is pasted back. */
  handoff?: 'claude' | 'gemini';
}

export const NOTE_KINDS: { kind: NoteKind; label: string; color: string }[] = [
  { kind: 'note', label: 'Note', color: '#fbf0b4' },
  { kind: 'observation', label: 'Observation', color: '#d9e8f6' },
  { kind: 'question', label: 'Question', color: '#e4def5' },
  { kind: 'criticism', label: 'Criticism', color: '#f8d9d3' },
  { kind: 'limitation', label: 'Limitation', color: '#f7e0c4' },
  { kind: 'idea', label: 'Research idea', color: '#d7ecd9' },
];

export const noteKind = (kind: NoteKind) => NOTE_KINDS.find((k) => k.kind === kind) ?? NOTE_KINDS[0]!;

/** Random id. `randomUUID` is missing on plain-http addresses such as a tablet opening a LAN server. */
export const newId = (): Id =>
  crypto.randomUUID?.() ?? [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
