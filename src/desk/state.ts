import type { DeskRouter } from './desk.ts';
import type { mountTunables } from './tunables.ts';
import type { mountWgsl } from './wgsl.ts';
import type { mountGesture } from './gesture.ts';
import type { Card, View, mountLayout } from './layout.ts';
import type { mountTurn } from './turn.ts';
import type { mountCards } from './cards.ts';
import type { mountFlights } from './flights.ts';
import type { Phys, mountBox } from './box.ts';
import type { mountPlayer } from './player.ts';
import type { mountTextures } from './textures.ts';
import type { Gpu, Shared, Sim, mountGpu } from './gpu.ts';
import type { mountUniforms } from './uniforms.ts';
import type { mountFrame } from './frame.ts';

export interface State {
  studio?: import('./studio.ts').Studio;
  root: HTMLElement;
  router: DeskRouter;
  signal: AbortSignal;
  addEventListener: <K extends keyof WindowEventMap>(type: K, fn: (e: WindowEventMap[K]) => void, opts?: AddEventListenerOptions) => void;
  dead: boolean;
  TS: number;
  view: View;
  nameBox: { x: number; baseline: number; size: number } | null;
  topZ: number;
  hovered: Card | null;
  page: number;
  dest: number;
  mouse: { x: number; y: number } | null;
  phys: Phys | null;
  videoSrc: Card | null;
  videoMix: number;
  probing: boolean;
  probeKey: string | null;
  gpu: Gpu | null;
  sim: Sim | null;
  adminSync: (() => void) | null;
  dealing: boolean;
  running: boolean;
  redraw: boolean;
  shared: Shared | null;
  sims: Sim[];
}
type TunablesPart = ReturnType<typeof mountTunables>;
type WgslPart = ReturnType<typeof mountWgsl>;
type GesturePart = ReturnType<typeof mountGesture>;
type LayoutPart = ReturnType<typeof mountLayout>;
type TurnPart = ReturnType<typeof mountTurn>;
type CardsPart = ReturnType<typeof mountCards>;
type FlightsPart = ReturnType<typeof mountFlights>;
type BoxPart = ReturnType<typeof mountBox>;
type PlayerPart = ReturnType<typeof mountPlayer>;
type TexturesPart = ReturnType<typeof mountTextures>;
type GpuPart = ReturnType<typeof mountGpu>;
type UniformsPart = ReturnType<typeof mountUniforms>;
type FramePart = ReturnType<typeof mountFrame>;

interface Parts {
  // tunables.ts
  HAND: TunablesPart['HAND']; font: TunablesPart['font']; T: TunablesPart['T'];
  reduced: TunablesPart['reduced']; STYLE: TunablesPart['STYLE'];
  // gesture.ts
  gesture: GesturePart['gesture'];
  // wgsl.ts
  AGENT_WGSL: WgslPart['AGENT_WGSL'];
  // layout.ts
  sources: LayoutPart['sources']; doorEl: LayoutPart['doorEl']; pageEl: LayoutPart['pageEl'];
  linksEl: LayoutPart['linksEl']; placeDom: LayoutPart['placeDom'];
  hinged: LayoutPart['hinged']; paperL: LayoutPart['paperL']; nameEl: LayoutPart['nameEl'];
  taglineEl: LayoutPart['taglineEl']; BOX_T: LayoutPart['BOX_T']; measure: LayoutPart['measure'];
  body: LayoutPart['body']; capped: LayoutPart['capped']; STRIP: LayoutPart['STRIP'];
  CAP_LH: LayoutPart['CAP_LH']; canvas: LayoutPart['canvas'];
  regionLabel: LayoutPart['regionLabel']; absorbance: LayoutPart['absorbance']; noteProfile: LayoutPart['noteProfile'];
  noteMesh: LayoutPart['noteMesh']; layout: LayoutPart['layout'];
  // turn.ts
  turn: TurnPart['turn']; clipLinks: TurnPart['clipLinks']; cam: TurnPart['cam'];
  regionFromUrl: TurnPart['regionFromUrl']; placePage: TurnPart['placePage']; setInert: TurnPart['setInert'];
  DOOR: TurnPart['DOOR']; door: TurnPart['door']; dirOf: TurnPart['dirOf']; span: TurnPart['span']; stepDoor: TurnPart['stepDoor'];
  cursor: TurnPart['cursor']; next: TurnPart['next']; drawStill: TurnPart['drawStill']; holdPage: TurnPart['holdPage'];
  rollR: TurnPart['rollR']; restD: TurnPart['restD']; farD: TurnPart['farD']; hull: TurnPart['hull'];
  NAMES: TurnPart['NAMES']; WARM_STEPS: TurnPart['WARM_STEPS']; syncInert: TurnPart['syncInert'];
  stepTurn: TurnPart['stepTurn'];
  // cards.ts
  deskX: CardsPart['deskX']; deskY: CardsPart['deskY']; unproj: CardsPart['unproj']; syncHover: CardsPart['syncHover'];
  stepCards: CardsPart['stepCards']; setHover: CardsPart['setHover']; pick3D: CardsPart['pick3D']; cancelInteractions: CardsPart['cancelInteractions'];
  // flights.ts
  pageDeck: FlightsPart['pageDeck']; decked: FlightsPart['decked']; endFlights: FlightsPart['endFlights']; sendHome: FlightsPart['sendHome'];
  homeOf: FlightsPart['homeOf']; pileUp: FlightsPart['pileUp']; freeSlot: FlightsPart['freeSlot'];
  mouthPose: FlightsPart['mouthPose']; flights: FlightsPart['flights']; drawFrom: FlightsPart['drawFrom'];
  gather: FlightsPart['gather']; atHome: FlightsPart['atHome']; deckClick: FlightsPart['deckClick']; pullFromBox: FlightsPart['pullFromBox']; releasePull: FlightsPart['releasePull'];
  putBack: FlightsPart['putBack']; overDeck: FlightsPart['overDeck'];
  easeOutQuart: FlightsPart['easeOutQuart']; pilePose: FlightsPart['pilePose'];
  DRAW: FlightsPart['DRAW']; boxGather: FlightsPart['boxGather']; drawMore: FlightsPart['drawMore']; serveDraw: FlightsPart['serveDraw'];
  stepFlights: FlightsPart['stepFlights']; INTRO_DELAY: FlightsPart['INTRO_DELAY'];
  // box.ts
  placeDecks: BoxPart['placeDecks']; releaseBody: BoxPart['releaseBody']; unpinPage: BoxPart['unpinPage']; arriveDeck: BoxPart['arriveDeck']; nearDeck: BoxPart['nearDeck'];
  throwWorld: BoxPart['throwWorld']; syncSheet: BoxPart['syncSheet']; outside: BoxPart['outside']; BOX: BoxPart['BOX']; resetBox: BoxPart['resetBox']; moveDeck: BoxPart['moveDeck'];
  guideReturn: BoxPart['guideReturn'];
  boxDims: BoxPart['boxDims']; boxLidPose: BoxPart['boxLidPose']; pileZ3: BoxPart['pileZ3']; eyeOf: BoxPart['eyeOf']; lidOf: BoxPart['lidOf']; tossedHull: BoxPart['tossedHull'];
  tallySetup: BoxPart['tallySetup']; eaten: BoxPart['eaten'];
  stepDecks: BoxPart['stepDecks']; stepThrows: BoxPart['stepThrows']; mass: BoxPart['mass'];
  bodyPose: BoxPart['bodyPose']; launchFlightBody: BoxPart['launchFlightBody']; spawnPulledBody: BoxPart['spawnPulledBody']; finishTossed: BoxPart['finishTossed'];
  overBoxScreen: BoxPart['overBoxScreen']; commitAtD: BoxPart['commitAtD'];
  // player.ts
  Player: PlayerPart['Player']; idle: PlayerPart['idle']; makePlayer: PlayerPart['makePlayer'];
  stepMedia: PlayerPart['stepMedia']; clipLists: PlayerPart['clipLists']; playlistFor: PlayerPart['playlistFor'];
  preloadClips: PlayerPart['preloadClips']; chain: PlayerPart['chain']; play: PlayerPart['play'];
  // textures.ts
  backLayout: TexturesPart['backLayout']; design: TexturesPart['design'];
  BOX_NAMES: TexturesPart['BOX_NAMES']; coverRect: TexturesPart['coverRect'];
  buildAtlas: TexturesPart['buildAtlas']; drawBack: TexturesPart['drawBack']; drawCard: TexturesPart['drawCard']; developStamp: TexturesPart['developStamp'];
  // gpu.ts
  initGpu: GpuPart['initGpu']; createShared: GpuPart['createShared']; createSim: GpuPart['createSim'];
  Q: GpuPart['Q'];
  // uniforms.ts
  writeUniforms: UniformsPart['writeUniforms']; eachBoxQuad: UniformsPart['eachBoxQuad']; cardAt: UniformsPart['cardAt'];
  G_AT: UniformsPart['G_AT']; CARD_AT: UniformsPart['CARD_AT']; U: UniformsPart['U'];
  CHIP_OFF: UniformsPart['CHIP_OFF']; CHIP_VEC4: UniformsPart['CHIP_VEC4']; clock: UniformsPart['clock'];
  VU_OFF: UniformsPart['VU_OFF'];
  // frame.ts
  encodeStep: FramePart['encodeStep']; encodeRender: FramePart['encodeRender'];
  chips: FramePart['chips']; chipHit: FramePart['chipHit']; stats: FramePart['stats'];
  chipUniforms: FramePart['chipUniforms']; reseed: FramePart['reseed']; recoverGpu: FramePart['recoverGpu']; bootLog: FramePart['bootLog'];
  bench: FramePart['bench']; dropChip: FramePart['dropChip']; setDayPhase: FramePart['setDayPhase']; main: FramePart['main']; time: FramePart['time'];
}

export type Desk = State & Parts;

let current: Desk;
export const currentDesk = () => current;
export const setDesk = (d: Desk) => { current = d; };
