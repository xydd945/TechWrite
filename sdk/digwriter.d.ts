/** DigWriter panel SDK v1. The host delivers only declared capabilities. */
type PanelAction = { id: string; value?: string; fields: Record<string,string | boolean>; sequence: number };
type Selection = { kind?: string; title?: string; time?: number; status?: string; source: string; intent: 'preview' | 'locate' };
type WireRecord = { start?: number; end?: number; label: string; fields: Record<string,unknown>; errors?: string[]; bytes?: number[] };
type DecodeInput = { bytes?: number[]; times?: number[]; records?: WireRecord[]; signals?: Record<string,{width:number; at:number[]; values:string[]}> };
type Callback<T> = (input:T)=>unknown|Promise<unknown>;
type Instrument = { panel: 'lab-network'|'lab-serial'|'lab-pcie' };
type CapturedRecord = { bytes: number[]; time: string|null; direction: string; protocol: string };
declare const DW: {
  ready(fn:()=>unknown|Promise<unknown>): void;
  onAction(name:string, handler:Callback<PanelAction>): void;
  onCommand(name:string, handler:Callback<unknown>): void;
  onSelection(handler:Callback<Selection>): void;
  decoder(id:string, handler:(input:DecodeInput)=>WireRecord[]|Promise<WireRecord[]>): void;
  text(id:string, value:unknown): void;
  view(html:string): void;
  plot(id:string, samples:number[]): void;
  status(text:string): void;
  service(name:"instruments", method:"selected", params:Instrument):Promise<CapturedRecord>;
  service(name:"instruments", method:"draft", params:Instrument & {bytes:number[]}):Promise<boolean>;
  service(name:string, method:string, params?:unknown):Promise<unknown>;
  storage:{ get(key:string):Promise<unknown>; set(key:string,value:unknown):Promise<boolean> };
};
