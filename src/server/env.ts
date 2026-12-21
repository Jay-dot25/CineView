export interface ServerEnv {databaseUrl?:string;sessionSecret?:string;nodeEnv:string}
/** Validate only configuration, never emit secret or database URL values. */
export function validateServerEnv(env:Record<string,string|undefined>):ServerEnv {
 const nodeEnv=env.NODE_ENV??'development',databaseUrl=env.DATABASE_URL||undefined,sessionSecret=env.SESSION_SECRET||undefined;
 if(databaseUrl){let protocol='';try{protocol=new URL(databaseUrl).protocol;}catch{throw new Error('DATABASE_URL must be a valid PostgreSQL URL');}if(!['postgres:','postgresql:'].includes(protocol))throw new Error('DATABASE_URL must use PostgreSQL');}
 if(nodeEnv==='production'&&databaseUrl&&(!sessionSecret||sessionSecret.length<32||new Set(sessionSecret).size<8))throw new Error('SESSION_SECRET must have at least 32 characters and 8 distinct characters when production DATABASE_URL is configured');
 return {databaseUrl,sessionSecret,nodeEnv};
}
