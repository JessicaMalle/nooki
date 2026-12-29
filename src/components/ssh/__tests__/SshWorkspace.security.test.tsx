// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { NookiConfig } from '@/types';
import { SshWorkspace } from '../SshWorkspace';

const {list, connections} = vi.hoisted(() => ({list:vi.fn(), connections:vi.fn()}));
vi.mock('@/lib/tauri', () => ({
  api: {sshListConnections: connections, sshListTransfers:async()=>[], sshListDir:list},
}));
vi.mock('@/lib/windowEvents',()=>({listen:async()=>()=>{}}));
vi.mock('@tauri-apps/api/webviewWindow',()=>({
  getCurrentWebviewWindow:()=>({onDragDropEvent:async()=>()=>{}}),
}));
vi.mock('../SshTerminalDrawer',()=>({SshTerminalDrawer:()=>null}));
vi.mock('../SshQuickLook',()=>({SshQuickLook:()=>null}));
vi.mock('../SshAdminPanel',()=>({SshAdminPanel:()=>null}));
vi.mock('../SshLocalPane',()=>({SshLocalPane:()=>null}));

afterEach(cleanup);

it('discards a late listing from a previously selected server',async()=>{
  const hosts=['alpha','beta'].map(id=>({
    id, host:id+'.example.org', name:id, port:22, user:'test', pinned_paths:[],
  }));
  const config={gitnook:{ssh_host:''},ssh:{hosts,default_view:'list',show_hidden_files:false}} as unknown as NookiConfig;
  connections.mockResolvedValue(hosts.map(({id})=>({host_id:id,state:'connected',remote_home:'/home/'+id})));
  const result=(name:string)=>({path:'/home/'+name,entries:[{
    path:'/home/'+name+'/item',name:name+'.txt',kind:'file',size:1,
  }]});
  let resolveFirst!: (value:unknown)=>void;
  const first=new Promise(resolve=>{resolveFirst=resolve;});
  list.mockImplementation((id:string)=>id==='alpha'?first:Promise.resolve(result(id)));
  render(<SshWorkspace config={config} onToast={vi.fn()} onConfigChanged={vi.fn()}/>);
  await waitFor(()=>expect(list).toHaveBeenCalledWith('alpha','/home/alpha',false));
  fireEvent.click(screen.getAllByText('beta')[0]);
  await screen.findByText('beta.txt');
  await act(async()=>{resolveFirst(result('alpha'));await first;});
  expect(screen.queryByText('alpha.txt')).toBeNull();
  expect(screen.getByText('beta.txt')).toBeTruthy();
});
