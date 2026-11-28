// Endpoints measured in the existing development reference crops, before per-case cropping.
const rect=(x0,y0,x1,y1)=>[[x0,y0],[x1,y0],[x1,y1],[x0,y1]];
const line=(x0,y0,x1,y1)=>[[x0,y0],[x1,y1]];
const bounds=(pixel,normalized)=>({pixel,normalized});
function view(name,frame,ring,visible=[],hidden=[]){
  return {name,frame,ring,visible,hidden,center:[],auxiliary:'exclude dimensions, transfer guides and watermark'};
}
export const references={
  '4-2-1':{bookCase:'4-2',page:29,box:[40,172,1150,967],angle:'第一角法（布置）',
    views:[view('top',bounds([154,600,456,902],[0,0,1,.93]),
      [[154,600],[456,600],[456,902],[299,902],[299,802],[154,802]],
      [line(223,600,223,701),line(223,701,456,701),line(294,701,294,802),
        line(299,802,456,802),line(369,802,369,902)])]},
  '4-2-2':{bookCase:'4-2',page:29,box:[40,970,1080,1670],angle:'第一角法（布置）',
    views:[view('top',bounds([147,1363,542,1646],[0,0,1,.68]),
      [[147,1363],[542,1363],[542,1646],[230,1646],[230,1447],[147,1447]],
      [line(457,1363,457,1646),line(457,1447,230,1447),line(457,1561,542,1561)])]},
  '4-2-3':{bookCase:'4-2',page:29,box:[1210,172,2250,951],angle:'第一角法（布置）',
    views:[view('left',bounds([1915,305,2132,543],[-.62,0,0,.65]),
      [[1915,305],[2132,305],[2132,543],[1971,543],[1971,382],[1915,382]],
      [line(1971,305,1971,382)],[line(2052,305,2052,543),line(1971,382,2132,382)])]},
  '4-2-4':{bookCase:'4-2',page:29,box:[1205,970,2220,1650],angle:'第一角法（布置）',
    views:[view('top',bounds([1330,1350,1670,1551],[0,0,1,.65]),rect(1330,1350,1670,1551),
      [line(1405,1350,1405,1438),line(1475,1350,1475,1438),line(1405,1438,1593,1438),line(1593,1438,1593,1551)],
      [1383,1417,1483,1517].map(y=>line(1330,y,1670,y)))]},
  '4-16':{bookCase:'4-16',page:38,box:[8,54,1147,1620],angle:'第一角法（布置）',
    views:[
      view('front',bounds([153,283,539,500],[0,0,1,.55]),
        [[153,500],[539,500],[539,283],[479,283],[479,357],[212,357],[212,283],[153,283]],
        [line(212,357,212,500),line(479,357,479,500),line(212,428,479,428),line(153,391,212,391),line(479,391,539,391)]),
      view('top',bounds([153,623,539,901],[0,0,1,.73]),
        [[153,623],[539,623],[539,901],[479,901],[479,832],[212,832],[212,901],[153,901]],
        [line(212,623,212,832),line(479,623,479,832),line(212,728,479,728),line(153,699,212,699),
          line(479,699,539,699),line(153,856,212,856),line(479,856,539,856)]),
      view('left',bounds([726,283,1004,500],[-.73,0,0,.55]),
        [[726,500],[1004,500],[1004,391],[960,391],[802,283],[726,283]],[],
        [line(726,357,831,357),line(831,357,831,429),line(831,429,935,429),line(935,429,935,500)])
    ],iso:'正等轴测只用于视觉对照'},
  '4-17':{bookCase:'4-17',page:38,box:[16,53,1146,1660],angle:'第一角法（布置）',
    views:[
      view('front',bounds([139,275,532,544],[0,0,1,.68]),
        [[139,544],[532,544],[532,275],[397,275],[205,470],[139,470]],[],
        [line(271,402,532,402)]),
      view('top',bounds([139,699,532,969],[0,0,1,.68]),rect(139,699,532,969),
        [line(205,699,205,969),line(271,789,532,789),line(271,879,532,879),line(271,789,271,879),
          line(397,699,397,789),line(397,879,397,969)]),
      view('left',bounds([711,275,982,544],[-.68,0,0,.68]),
        [[711,544],[982,544],[982,275],[891,275],[891,402],[801,402],[801,275],[711,275]],
        [line(711,470,982,470)])
    ],iso:'正等轴测只用于视觉对照'},
  '4-19':{bookCase:'4-19',page:39,box:[17,60,1140,1620],angle:'给定侧视按第一角法解释',
    views:[],iso:'教材只给正等轴测，无第三正投影'}
};
export const holdout=[{id:'4-3',page:30},{id:'4-18',page:39}];

export function normalize(spec){
  const [x0,y0,x1,y1]=spec.frame.pixel,[u0,v0,u1,v1]=spec.frame.normalized;
  const native=([x,y])=>[u0+(x-x0)*(u1-u0)/(x1-x0),v0+(y1-y)*(v1-v0)/(y1-y0)];
  const boundary=spec.ring.map((p,i)=>[p,spec.ring[(i+1)%spec.ring.length]]);
  const lines=[['outline',boundary],['edge',spec.visible],['hidden',spec.hidden],['center',spec.center]]
    .flatMap(([kind,items])=>items.map(([a,b])=>({kind,from:native(a),to:native(b),pixels:[a,b]})));
  return {view:spec.name,unit:'normalized',hiddenComplete:true,ring:spec.ring.map(native),lines,frame:spec.frame};
}
