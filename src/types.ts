export type AppScreen = 'landing' | 'workspace' | 'editor';

export type WorkspaceSection = 'clone' | 'saved' | 'support';

export type PageType = 'sales' | 'vsl' | 'capture' | 'checkout';

export type EditorTab = 'checkouts' | 'visual' | 'code';

export type DeviceMode = 'desktop' | 'mobile';

export type ElementKind =
  | 'kicker'
  | 'heading'
  | 'subheading'
  | 'text'
  | 'button'
  | 'price'
  | 'image'
  | 'bullet';

export interface PageElement {
  id: string;
  sectionId: string;
  kind: ElementKind;
  label: string;
  content: string;
  href?: string;
  imageUrl?: string;
  imageAlt?: string;
  textColor?: string;
  bgColor?: string;
  isCheckout?: boolean;
  provider?: string;
  hidden?: boolean;
}

export interface PageSection {
  id: string;
  name: string;
  kind: 'topbar' | 'hero' | 'video' | 'benefits' | 'offer' | 'guarantee' | 'footer';
  bgColor: string;
  textColor: string;
  hidden?: boolean;
}

export interface ExtractedButton {
  id: string;
  tag: string;
  text: string;
  href: string;
  isCheckout: boolean;
  provider: string;
}

export interface ExtractedImage {
  id: string;
  src: string;
  alt: string;
}

export interface ExtractedVideo {
  id: string;
  provider: string;
  url: string;
  embedUrl: string;
  thumbUrl?: string;
  label?: string;
  width?: number;
}

export interface LiveTextSegment {
  index: number;
  text: string;
  tag?: string;
  color?: string;
  animated?: boolean;
}

export interface SelectedLiveElement {
  id: string;
  tag: string;
  text: string;
  href?: string;
  src?: string;
  alt?: string;
  imgWidth?: number;
  imgHeight?: number;
  imgNaturalWidth?: number;
  imgNaturalHeight?: number;
  isVideo?: boolean;
  videoUrl?: string;
  videoEmbedUrl?: string;
  videoProvider?: string;
  videoThumb?: string;
  videoWidth?: number;
  videoHeight?: number;
  videoRatio?: string;
  color?: string;
  bgColor?: string;
  hidden?: boolean;
  isImage: boolean;
  isLinkOrButton: boolean;
  isIcon?: boolean;
  iconTag?: string;
  emojis?: string[];
  fontSize?: number;
  boxWidth?: number;
  boxPadding?: string;
  singleLine?: boolean;
  iconSize?: number;
  offsetX?: number;
  offsetY?: number;
  isAccordion?: boolean;
  accordionOpen?: boolean;
  segments?: LiveTextSegment[];
}

export interface ClonedPage {
  id: string;
  mode?: 'live' | 'template';
  renderMode?: 'static' | 'browser';
  sourceUrl: string;
  finalUrl?: string;
  domain: string;
  title: string;
  pageType: PageType;
  createdAt: string;
  updatedAt: string;
  sections: PageSection[];
  elements: PageElement[];
  rawHtml?: string;
  buttons?: ExtractedButton[];
  images?: ExtractedImage[];
  videos?: ExtractedVideo[];
  warnings?: string[];
  customHtmlOverride?: string;
  // Independent mobile variant (edits on mobile never alter desktop and vice versa)
  mobileRawHtml?: string;
  mobileCustomHtmlOverride?: string;
  mobileEdited?: boolean;
  mobileButtons?: ExtractedButton[];
  mobileImages?: ExtractedImage[];
  mobileVideos?: ExtractedVideo[];
  mobileSections?: PageSection[];
  mobileElements?: PageElement[];
}

export const PAGE_TYPE_LABELS: Record<PageType, string> = {
  sales: 'Página de vendas',
  vsl: 'VSL',
  capture: 'Página de captura',
  checkout: 'Checkout',
};
