import React, { useState, useEffect, useRef } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Download, Loader2 } from 'lucide-react';
import { supabase } from '@/lib/supabaseClient';
import { META_COLUMNS, exportColumns, defaultExportSelection, canExportSurvey, assertExportAccess, buildExportData, buildWorkbook, exportFileName, downloadCsv } from '@/lib/survey-export';

export default function ExportColumnsModal({open,onClose,survey,responses=[],recipients=[],employee,permissions}) {
  const allCols=exportColumns(survey);
  const [selected,setSelected]=useState({});
  const [format,setFormat]=useState('xlsx');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const lock=useRef(false);
  const alive=useRef(false);
  useEffect(()=>{alive.current=true; return ()=>{alive.current=false;};},[]);
  useEffect(()=>{
    if(open){setSelected(defaultExportSelection(survey));setFormat('xlsx');setError('');}
  },[open,survey?.id]);
  const allowed=canExportSurvey(permissions,employee,survey);
  const selectedCount=allCols.filter(c=>selected[c.key]===true).length;
  const toggle=key=>setSelected(prev=>({...prev,[key]:!prev[key]}));
  const handleExport=async()=>{
    if(!allowed || !selectedCount || !responses.length || lock.current) return;
    lock.current=true;setBusy(true);setError('');
    try {
      const XLSX=format==='xlsx'?await import('xlsx'):null;
      const data=buildExportData({survey,responses,recipients,selected});
      const workbook=XLSX?buildWorkbook(XLSX,data):null;
      const name=exportFileName(survey.title,format);
      await assertExportAccess(supabase,employee,survey);
      if(!alive.current) return;
      if(XLSX) XLSX.writeFile(workbook,name);
      else downloadCsv(data.rows,name);
      onClose();
    } catch(e) { if(alive.current) setError(e?.message || 'Não foi possível exportar os resultados.'); }
    finally {lock.current=false;if(alive.current)setBusy(false);}
  };
  const renderColumns=columns=>columns.map(column=>(
    <label key={column.key} className="flex items-center gap-3 py-1.5 px-2 rounded hover:bg-muted cursor-pointer">
      <Checkbox checked={!!selected[column.key]} disabled={busy} onCheckedChange={()=>toggle(column.key)}/>
      <span className="text-sm">{column.label}</span>
    </label>
  ));
  return (
    <Dialog open={open && allowed} onOpenChange={next=>{if(!next && !lock.current)onClose();}}>
      <DialogContent className="max-w-sm" onEscapeKeyDown={e=>{if(busy)e.preventDefault();}} onPointerDownOutside={e=>{if(busy)e.preventDefault();}}>
        <DialogHeader><DialogTitle>Selecionar colunas para exportar</DialogTitle></DialogHeader>
        <div className="space-y-3 py-2">
          <fieldset disabled={busy} className="space-y-2">
            <legend className="text-xs font-semibold text-muted-foreground">Formato do ficheiro</legend>
            <label className="flex items-center gap-2 text-sm"><input type="radio" name="export-format" checked={format==='xlsx'} onChange={()=>setFormat('xlsx')}/> Excel (.xlsx) — respostas e estatísticas</label>
            <label className="flex items-center gap-2 text-sm"><input type="radio" name="export-format" checked={format==='csv'} onChange={()=>setFormat('csv')}/> CSV (.csv) — respostas</label>
          </fieldset>
          <p className="text-xs text-muted-foreground">{format==='xlsx'?'As estatísticas por pergunta incluem apenas as perguntas selecionadas.':'CSV separado por ponto e vírgula. Para preservar zeros iniciais nos números de funcionário ao abrir no Excel, prefira o formato XLSX.'}</p>
          <div className="flex gap-2"><Button size="sm" variant="outline" disabled={busy} onClick={()=>setSelected(Object.fromEntries(allCols.map(c=>[c.key,true])))}>Selecionar todas</Button><Button size="sm" variant="outline" disabled={busy} onClick={()=>setSelected({})}>Limpar</Button></div>
          <div className="space-y-1 max-h-60 overflow-y-auto pr-1">
            <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide pt-1 pb-1">Dados do funcionário</p>
            {renderColumns(META_COLUMNS)}
            {allCols.length>META_COLUMNS.length && <><p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide pt-3 pb-1">Perguntas</p>{renderColumns(allCols.slice(META_COLUMNS.length))}</>}
          </div>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        </div>
        <DialogFooter className="gap-2">
          <Button variant="outline" disabled={busy} onClick={onClose}>Cancelar</Button>
          <Button onClick={handleExport} disabled={busy || !allowed || !selectedCount || !responses.length}>
            {busy?<Loader2 className="w-4 h-4 mr-2 animate-spin"/>:<Download className="w-4 h-4 mr-2"/>}
            {busy?'A exportar…':`Exportar (${selectedCount} col.)`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
