import React,{useEffect} from 'react';
import {act,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {describe,it,expect,vi} from 'vitest';
import WelcomeGate from '../../../src/renderer/app/welcome/WelcomeGate';
import {snapshotWelcomeAudience,welcomeCompleted,WELCOME_KEY,getWelcomeDestination} from '../../../src/renderer/app/welcome/welcomeState';
vi.mock('../../../src/renderer/components/layout/WindowTitlebar',()=>({default:()=> <div>Window controls</div>}));
describe('Adaptive v5 startup ownership',()=>{
  it('captures new versus upgrading audience without treating appearance defaults as a prior profile',()=>{
    localStorage.setItem('orion_theme','dark');expect(snapshotWelcomeAudience()).toBe('new');localStorage.setItem('orion_saved','[{"id":7}]');expect(snapshotWelcomeAudience()).toBe('upgrader');
  });
  it('does not mount Home/media or persist completion behind an interrupted Welcome',async()=>{
    window.electron={getAppVersion:vi.fn(async()=> '5.0.0'),feedbackState:vi.fn()};const mount=vi.fn();function Media(){useEffect(mount,[]);return <div>Home media</div>;}
    const view=render(<WelcomeGate audience="upgrader"><Media/></WelcomeGate>);
    await screen.findByRole('heading',{name:'Welcome to Orion 5.0'});expect(mount).not.toHaveBeenCalled();expect(welcomeCompleted()).toBe(false);expect(window.electron.feedbackState).not.toHaveBeenCalled();view.unmount();
    render(<WelcomeGate audience="upgrader"><Media/></WelcomeGate>);await screen.findByRole('heading',{name:'Welcome to Orion 5.0'});
    fireEvent.click(screen.getByRole('button',{name:'Continue to Orion'}));await screen.findByText('Home media');expect(welcomeCompleted()).toBe(true);expect(mount).toHaveBeenCalledOnce();
  });
  it('keeps Home unmounted when native startup identity is delayed beyond its retry timeout',async()=>{
    vi.useFakeTimers();let resolve;window.electron={getAppVersion:()=>new Promise(done=>resolve=done)};
    try{render(<WelcomeGate audience="new"><div>Home media</div></WelcomeGate>);
      await act(async()=>vi.advanceTimersByTimeAsync(5000));expect(screen.queryByText('Home media')).toBeNull();
      expect(screen.getByRole('button',{name:'Try again'})).toBeVisible();
      await act(async()=>resolve('5.0.0'));expect(screen.getByRole('heading',{name:'Two worlds. One Orion.'})).toBeVisible();expect(screen.queryByText('Home media')).toBeNull();
    }finally{vi.useRealTimers();}
  });
  it('does not repeat for a patch release and keeps completion local',async()=>{
    localStorage.setItem(WELCOME_KEY,JSON.stringify({schema:1,major:5}));window.electron={getAppVersion:async()=> '5.0.1'};
    render(<WelcomeGate audience="upgrader"><div>Ready destination</div></WelcomeGate>);await screen.findByText('Ready destination');expect(screen.queryByRole('dialog')).toBeNull();
  });
  it('Enter Music Planet persists deliberate dismissal before mounting that destination',async()=>{
    window.electron={getAppVersion:async()=> '5.0.0'};render(<WelcomeGate audience="new"><div>Ready</div></WelcomeGate>);
    await screen.findByRole('heading',{name:'Two worlds. One Orion.'});fireEvent.click(screen.getByRole('button',{name:/Enter Music Planet/}));await waitFor(()=>expect(welcomeCompleted()).toBe(true));expect(getWelcomeDestination()).toBe('music-home');
  });
});
