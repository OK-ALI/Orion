import React from 'react';
import {fireEvent,render,screen,waitFor} from '@testing-library/react';
import {describe,it,expect,vi} from 'vitest';
import FeedbackPage from '../../../src/renderer/features/feedback/FeedbackPage';
import {distinctReportText,feedbackArea} from '../../../src/renderer/features/feedback/feedbackPresentation';
const draft={type:'problem',area:'Settings',subject:'',message:'',usefulness:'',replyEmail:'',severity:'Annoying',includeDiagnostics:true,includePrevious:false,screenshot:null,frozen:false};
function bridge(initial={}){let current={draft:{...draft,...initial},receipts:[],available:true};
  const api={feedbackState:vi.fn(async()=>({ok:true,data:current})),feedbackSaveDraft:vi.fn(async input=>{current={...current,draft:{...current.draft,...input}};return {ok:true,data:current};}),
    feedbackPreview:vi.fn(async()=>({ok:true,data:{severity:current.draft.severity,diagnostics:{app:{version:'4.0.0',device:'Windows 11'},context:{area:'Settings',online:true,profile:'balanced',reducedMotion:false},events:[{code:'CONTROLLED_FAILURE'}]}}})),
    feedbackSend:vi.fn(async()=>{const sent={...current.draft,feedbackId:'ORN-FB-'+'A'.repeat(24),at:Date.now(),diagnosticsIncluded:true,screenshotIncluded:false};current={draft:null,receipts:[sent],available:true};return {ok:true,data:{...current,sent}};})};
  window.electron=api;return api;}
describe('Desktop Feedback form (mocked transport)',()=>{
  it('shows selected severity and safe event information before sending',async()=>{
    bridge();render(<FeedbackPage onBack={()=>{}}/>);await screen.findByLabelText('Title');fireEvent.click(screen.getByRole('button',{name:'View included information'}));
    expect(await screen.findByText('Severity: Annoying')).toBeVisible();expect(screen.getByText('CONTROLLED_FAILURE')).toBeVisible();expect(screen.getByRole('button',{name:'Close dialog'})).toHaveFocus();fireEvent.keyDown(document,{key:'Escape'});await waitFor(()=>expect(screen.queryByRole('dialog')).toBeNull());
  });
  it.each(['problem','idea','general'])('renders identical subject and message once for %s confirmation and History',async type=>{
    const api=bridge();render(<FeedbackPage onBack={()=>{}}/>);await screen.findByLabelText('Title');
    if(type!=='problem')fireEvent.click(screen.getByRole('button',{name:type==='idea'?'Suggest a Feature':'General Feedback'}));
    fireEvent.change(screen.getByLabelText('Title'),{target:{value:'One report text'}});fireEvent.change(screen.getByLabelText(type==='problem'?'What happened?':type==='idea'?'Your idea':'Your message'),{target:{value:'One report text'}});
    if(type==='idea')fireEvent.change(screen.getByLabelText('How would this help?'),{target:{value:'A useful improvement'}});
    fireEvent.click(screen.getByRole('button',{name:'Send',exact:true}));await screen.findByRole('heading',{name:'Feedback sent'});expect(screen.getAllByText('One report text')).toHaveLength(1);expect(api.feedbackSend).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button',{name:'View Feedback History'}));expect(screen.getAllByText('One report text')).toHaveLength(1);
  });
  it('does not send stale saved content when the newest draft cannot be saved',async()=>{
    const api=bridge();api.feedbackSaveDraft.mockResolvedValue({ok:false,error:'STORAGE_UNAVAILABLE'});
    render(<FeedbackPage onBack={()=>{}}/>);await screen.findByLabelText('Title');
    fireEvent.change(screen.getByLabelText('Title'),{target:{value:'Newest title'}});
    fireEvent.change(screen.getByLabelText('What happened?'),{target:{value:'Newest report'}});
    fireEvent.click(screen.getByRole('button',{name:'Send',exact:true}));
    await screen.findByRole('alert');expect(api.feedbackSend).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Title')).toHaveValue('Newest title');
  });
  it('labels disabled diagnostics honestly in the preview',async()=>{
    const api=bridge();api.feedbackPreview.mockResolvedValue({ok:true,data:{included:false,severity:'Minor',diagnostics:{app:{version:'4.0.0',device:'Windows'},context:{area:'Settings'},events:[]}}});
    render(<FeedbackPage onBack={()=>{}}/>);await screen.findByLabelText('Title');fireEvent.click(screen.getByRole('button',{name:'View included information'}));
    expect(await screen.findByText('Diagnostics are turned off. These events will not be attached.')).toBeVisible();
  });
  it.each(['problem','idea','general'])('keeps a restored %s message label independent of saved content',async type=>{
    bridge({type,message:'Saved report content',usefulness:type==='idea'?'Saved usefulness':''});render(<FeedbackPage onBack={()=>{}}/>);
    const label=type==='problem'?'What happened?':type==='idea'?'Your idea':'Your message';
    const input=await screen.findByLabelText(label,{exact:true});expect(input).toHaveAccessibleName(label);expect(input).toHaveValue('Saved report content');
    fireEvent.change(input,{target:{value:'Edited report content'}});expect(input).toHaveValue('Edited report content');
    if(type==='idea')expect(screen.getByLabelText('How would this help?',{exact:true})).toHaveValue('Saved usefulness');
  });
  it('refreshes frozen native state after an uncertain send so editing is locked and Retry is visible',async()=>{
    const initial={subject:'Offline report',message:'A persisted report'};const api=bridge(initial);
    api.feedbackSend.mockImplementationOnce(async()=>{api.feedbackState.mockResolvedValue({ok:true,data:{draft:{...draft,...initial,frozen:true},receipts:[],available:true}});return {ok:false,error:'UNCONFIRMED'};});
    render(<FeedbackPage onBack={()=>{}}/>);await screen.findByLabelText('Title');fireEvent.click(screen.getByRole('button',{name:'Send',exact:true}));
    expect(await screen.findByRole('button',{name:'Retry sending'})).toBeEnabled();expect(screen.getByLabelText('Title')).toBeDisabled();expect(screen.getByLabelText('What happened?',{exact:true})).toHaveValue('A persisted report');
    expect(screen.getByRole('alert')).toHaveTextContent('Delivery could not be confirmed');fireEvent.click(screen.getByRole('button',{name:'Retry sending'}));await screen.findByRole('heading',{name:'Feedback sent'});expect(api.feedbackSend).toHaveBeenCalledTimes(2);
  });
  it('keeps text undo and dialog shortcuts inside the new Feedback experience',async()=>{
    bridge({message:'Editable draft'});const routed=vi.fn();window.addEventListener('keydown',routed);
    try{render(<FeedbackPage onBack={()=>{}}/>);const input=await screen.findByLabelText('What happened?',{exact:true});fireEvent.keyDown(input,{key:'z',ctrlKey:true});expect(routed).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button',{name:'View included information'}));await screen.findByRole('dialog');fireEvent.keyDown(screen.getByRole('button',{name:'Close dialog'}),{key:'f',ctrlKey:true});expect(routed).not.toHaveBeenCalled();
    }finally{window.removeEventListener('keydown',routed);}
  });
  it('normalizes equivalent report text and remembers both-world diagnostic areas',()=>{
    expect(distinctReportText('One  report','one report')).toBe('');expect(feedbackArea('music-settings')).toBe('Music Planet');expect(feedbackArea('tv')).toBe('TV');
  });
});
