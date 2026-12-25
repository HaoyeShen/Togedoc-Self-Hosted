import type {Doc} from 'yjs';
import type {Kind} from '../personal/store';
export const shapes: Record<Kind,string>;
export function generatedFile(type:Kind,output:string):{name:string;content:Record<string,unknown>};
export function initializeGenerated(doc:Doc,type:Kind,content:Record<string,unknown>):void;
