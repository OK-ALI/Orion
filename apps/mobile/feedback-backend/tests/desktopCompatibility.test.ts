import {describe,it,expect} from 'vitest';
import {validateSubmission} from '../src/validation';
const base={schema:1,submittedAt:Date.now(),requestId:crypto.randomUUID(),clientId:crypto.randomUUID(),type:'problem',area:'Settings',subject:'Safe compatibility fixture',message:'A fixture only',severity:'Minor',version:'4.0.0'};
describe('additive Desktop schema 1 compatibility',()=>{
  it.each(['android','ios','web','windows'])('retains the schema 1 %s contract',platform=>expect(validateSubmission({...base,platform}).platform).toBe(platform));
  it('accepts Music Planet without widening diagnostics or arbitrary platform values',()=>{
    expect(validateSubmission({...base,platform:'windows',area:'Music Planet'}).area).toBe('Music Planet');
    expect(()=>validateSubmission({...base,platform:'unknown'})).toThrow();
    expect(()=>validateSubmission({...base,platform:'windows',diagnostics:{schema:1,rawLogs:'private'}})).toThrow();
  });
});
