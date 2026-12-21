/** Only explicitly supplied non-sensitive metadata should be logged. */
export function logEvent(level:'info'|'warn'|'error',event:string,fields:Record<string,string|number|boolean|null>={}):void {const line=JSON.stringify({timestamp:new Date().toISOString(),level,event,...fields});if(level==='error')console.error(line);else if(level==='warn')console.warn(line);else console.info(line);}
