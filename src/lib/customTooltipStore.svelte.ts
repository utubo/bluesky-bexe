import { getProfileWithCache, type AppBskyActorDefs } from '$lib/bsky';
import { type EmbedImage } from '$lib/embedMedia';

export interface CustomTooltipState {
  images: string[];
  profile: AppBskyActorDefs.ProfileViewDetailed | null;
  text: string;
  title: string;
}

export const customTooltip = $state<CustomTooltipState>({
  images: [],
  profile: null,
  text: '',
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
  if (nextTarget) {
    document.body.classList.remove('custom-tooltip-keep');
  } else {
    document.body.classList.add('custom-tooltip-keep');
    const focusin = (e: Event) => {
      if (!(e.target as HTMLElement)?.closest('.custom-tooltip')) {
        document.body.classList.remove('custom-tooltip-keep');
        document.removeEventListener('focusin', focusin);
        document.removeEventListener('click', focusin);
      }
    }
    document.addEventListener('focusin', focusin);
    document.addEventListener('click', focusin);
  }
}

export function popupImages(urls: string[], e?: MouseEvent) {
  nextRequestId();
  customTooltip.images = [...urls];
  customTooltip.profile = null;
  customTooltip.text = '';
  customTooltip.title = '';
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
  customTooltip.text = '';
  customTooltip.title = '';
  setTarget(e);
}

export async function popupText(title: string, text: string, e?: MouseEvent) {
  customTooltip.images = [];
  customTooltip.profile = null;
  customTooltip.text = text;
  customTooltip.title = title;
  setTarget(e);
}

