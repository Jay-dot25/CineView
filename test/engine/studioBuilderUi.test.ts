// @vitest-environment jsdom
import * as React from 'react';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import StudioWorkspace from '@/components/studio/StudioWorkspace';
import ViewerShell from '@/components/viewer/ViewerShell';
import { useStudioStore } from '@/store/useStudioStore';
import { useBookingStore } from '@/store/useBookingStore';
import { screeningFromSpec } from '@/engine/auditorium/screening';
import { AUDITORIUM_PRESETS } from '@/engine/auditorium/presets';

vi.mock('next/dynamic',()=>({default:()=>()=>null}));
vi.stubGlobal('React',React);
(globalThis as typeof globalThis & {IS_REACT_ACT_ENVIRONMENT:boolean}).IS_REACT_ACT_ENVIRONMENT=true;
let container:HTMLDivElement;
const button=(text:string)=>{const element=[...container.querySelectorAll('button')].find(x=>x.textContent?.trim()===text);if(!element)throw new Error(`Missing button ${text}`);return element;};
beforeEach(()=>{vi.useFakeTimers();useStudioStore.getState().loadPreset('curved-dolby');container=document.createElement('div');document.body.append(container);});
afterEach(()=>{container.remove();vi.clearAllTimers();vi.useRealTimers();});
describe('Studio Builder navigation',()=>{
 it('keeps the chosen obstacle editable after visiting What-If',async()=>{
  const root=createRoot(container);
  await act(async()=>{root.render(createElement(StudioWorkspace));});
  await act(async()=>{button('+ Pillar').click();});
  expect((container.querySelector('select[aria-label="Obstacle"]') as HTMLSelectElement).value).toBe('pillar-1');
  await act(async()=>{button('What-If').click();});
  await act(async()=>{button('Builder').click();});
  expect((container.querySelector('select[aria-label="Obstacle"]') as HTMLSelectElement).value).toBe('pillar-1');
  await act(async()=>{button('Remove obstacle').click();});
  expect(useStudioStore.getState().draftSpec.obstacles.some(x=>x.id==='pillar-1')).toBe(false);
  await act(async()=>{root.unmount();});
 });
});

describe('Viewer graphics control',()=>{
 it('keeps the 2D toggle in an in-flow toolbar outside the viewport',async()=>{
  const root=createRoot(container);
  await act(async()=>{root.render(createElement(ViewerShell,{title:'Test',layout:null,selectedIds:[],onToggleSeat:()=>{},screenLabel:'Screen',children:createElement('div',{'data-testid':'viewport'})}));});
  const toggle=[...container.querySelectorAll('button')].find(button=>/2D Only|Enable 3D/.test(button.textContent??''))!,toolbar=toggle.closest('header')!,viewport=container.querySelector('[data-testid="viewport"]')!;
  expect(toggle.textContent).toMatch(/2D Only|Enable 3D/);expect(toolbar.className).toContain('shrink-0');expect(toggle.className).not.toContain('absolute');expect(toolbar.contains(viewport)).toBe(false);expect(toolbar.compareDocumentPosition(viewport)&Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  const dock=container.querySelector('[aria-label="Selected seats"]')!;
  expect(dock.className).toContain('shrink-0');expect(dock.className).not.toContain('absolute');expect(viewport.compareDocumentPosition(dock)&Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  await act(async()=>{button('Details & tools').click();});
  expect(button('Details & tools').getAttribute('aria-expanded')).toBe('true');
  expect(container.querySelector('[aria-label="Seat details and tools"]')?.className).toContain('flex');
  const seatSlider=container.querySelector<HTMLInputElement>('[aria-label="Eye height above row floor"]')!;
  expect(seatSlider.min).toBe('0.75');expect(seatSlider.max).toBe('1.45');
  await act(async()=>{useBookingStore.getState().loadScreeningObject(screeningFromSpec(AUDITORIUM_PRESETS['curved-dolby']));button('Analysis').click();});
  const analysisSlider=container.querySelector<HTMLInputElement>('[aria-label="Custom seated eye height above row floor"]')!;
  expect(analysisSlider.min).toBe('0.75');expect(analysisSlider.max).toBe('1.45');
  await act(async()=>{root.unmount();});
 });
});
