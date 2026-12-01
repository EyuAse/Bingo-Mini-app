import type { Request, Response } from 'express';
import { parseHistoryOptions, getPlayerGameHistory, InvalidHistoryRequest, type ReportQuery } from './adminPlayerReporting.ts';

export function createPlayerHistoryHandler(snapshot: <T>(read:(query:ReportQuery)=>Promise<T>)=>Promise<T>) {
  return async (req:Request,res:Response) => {
    try {
      const id=String(req.params.id||'').trim();
      const options=parseHistoryOptions(id,req.query);
      const report=await snapshot(async run=>{
        if(!(await run('SELECT id FROM users WHERE id=$1',[id])).rows.length)return null;
        return getPlayerGameHistory(run,id,options);
      });
      if(!report)return res.status(404).json({success:false,error:'Player not found'});
      return res.json({success:true,...report});
    }catch(error){
      if(error instanceof InvalidHistoryRequest)return res.status(400).json({success:false,error:error.message});
      console.error('[Admin Player History Error]',error);
      return res.status(500).json({success:false,error:'Failed to retrieve player game history'});
    }
  };
}
