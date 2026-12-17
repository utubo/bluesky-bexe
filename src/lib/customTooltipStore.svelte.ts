import { getProfileWithCache, type AppBskyActorDefs } from '$lib/bsky';
import { type EmbedImage } from '$lib/embedMedia';

export interface CustomTooltipState {
  images: string[];
  profile: AppBskyActorDefs.ProfileViewDetailed | null;
  title: string;
  text: string;
  compareText: string;
  asModal: boolean;
}

export const customTooltip = $state<CustomTooltipState>({
  images: [],
  profile: null,
  title: '',
  text: '',
  compareText: '',
  asModal: false,
});

const TAGET_CLASS = 'custom-tooltip-target';
let customTooltipTarget: Element | null = null;
let tooltipRequestSeq = 0;

function nextRequestId(): number {
  tooltipRequestSeq += 1;
  return tooltipRequestSeq;
}

function setTarget(e?: MouseEvent) {
  customTooltipTarget?.classList?.remove(TAGET_CLASS);
  const nextTarget = e?.target as HTMLElement;
  nextTarget?.classList?.add(TAGET_CLASS);
  customTooltipTarget = nextTarget;;
  customTooltip.asModal = !nextTarget;
}

export function popupImages(urls: string[], e?: MouseEvent) {
  nextRequestId();
  customTooltip.images = [...urls];
  customTooltip.profile = null;
  customTooltip.title = '';
  customTooltip.text = '';
  customTooltip.compareText = '';
  setTarget(e);
}

export function popupEmbedImages(embedImages: EmbedImage[], e?: MouseEvent) {
  popupImages(embedImages.map(i => i.thumb || i.fullsize), e);
}

export async function popupProfile(did: string, e?: MouseEvent){
  const reqId = nextRequestId();
  const profile = await getProfileWithCache(did);
  if (reqId !== tooltipRequestSeq) return;
  customTooltip.images = [];
  customTooltip.profile = profile;
  customTooltip.title = '';
  customTooltip.text = '';
  customTooltip.compareText = '';
  setTarget(e);
}

export async function popupText(title: string, text: string, e?: MouseEvent) {
  customTooltip.images = [];
  customTooltip.profile = null;
  customTooltip.title = title;
  customTooltip.text = text;
  customTooltip.compareText = '';
  setTarget(e);
}

export async function popupDiff(title: string, text: string, original: string, e?: MouseEvent) {
  customTooltip.images = [];
  customTooltip.profile = null;
  customTooltip.title = title;
  customTooltip.text = text;
  customTooltip.compareText = original;
  setTarget(e);
}

