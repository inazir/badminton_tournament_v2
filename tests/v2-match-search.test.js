const test=require("node:test"), assert=require("node:assert");
const MS=require("../v2-model.js").matchSearch;
const E=[
 {number:37,category:"Men",first:"Anik + Rahim",second:"Karim + Jamal",court:"Court 2",time:"15:30",status:"scheduled",group:"Group A",stage:"Group"},
 {number:38,category:"Men",first:"Sakib + Tanvir",second:"Anik + Rahim",court:"Court 10",time:"15:00",status:"in-progress",group:"Group A",stage:"Group"},
 {number:39,category:"Kids",first:"Nuraz",second:"Arif",court:"Court 2",time:"",status:"completed",resultType:"walkover",group:"Group B",stage:"Final"},
 {number:40,category:"Kids",first:"Arif",second:"Nuraz",court:"Court 1",time:"16:00",status:"suspended",group:"Group B",stage:"Group"},
 {number:41,category:"Kids",first:"Arif",second:"Nuraz",court:"Court 1",time:"16:00",status:"cancelled",group:"Group B",stage:"Group"},
];
test("search number/team/player/court",()=>{
 assert.deepEqual(MS.apply(E,{q:"M37"}).map(e=>e.number),[37]);
 assert.deepEqual(MS.apply(E,{q:"37"}).map(e=>e.number),[37]);
 assert.deepEqual(MS.apply(E,{q:" m37 "}).map(e=>e.number),[37]);
 assert.equal(MS.apply(E,{q:"anik"}).length,2);
 assert.equal(MS.apply(E,{q:"court 2"}).length,2);
 assert.equal(MS.apply(E,{q:"rahim court 10"}).length,1);
});
test("filters combine + status groups",()=>{
 assert.deepEqual(MS.apply(E,{filters:{category:["Kids"],status:["completed"]}}).map(e=>e.number),[39]);
 assert.deepEqual(MS.apply(E,{filters:{status:["live"]}}).map(e=>e.number),[38]);
 assert.deepEqual(MS.apply(E,{filters:{status:["suspended"]}}).map(e=>e.number),[40]);
 assert.deepEqual(MS.apply(E,{filters:{player:["Rahim"],court:["Court 10"]}}).map(e=>e.number),[38]);
 assert.deepEqual(MS.apply(E,{q:"arif",filters:{stage:["Final"]}}).map(e=>e.number),[39]);
 assert.equal(MS.apply(E,{filters:{}}).length,5);
});
test("sorts, missing time, natural court, no mutation",()=>{
 const before=E.map(e=>e.number);
 assert.deepEqual(MS.apply(E,{sort:"time-asc"}).map(e=>e.number),[38,37,40,41,39]);
 assert.deepEqual(MS.apply(E,{sort:"time-desc"})[0].number,40);
 assert.deepEqual(MS.apply(E,{sort:"number-desc"}).map(e=>e.number),[41,40,39,38,37]);
 assert.deepEqual(MS.apply(E,{sort:"court-asc"}).map(e=>e.court),["Court 1","Court 1","Court 2","Court 2","Court 10"]);
 assert.equal(MS.apply(E,{sort:"alpha"})[0].first,"Anik + Rahim");
 assert.deepEqual(E.map(e=>e.number),before);
});
test("options + url round trip + invalid ignored",()=>{
 const o=MS.options(E); assert.deepEqual(o.category,["Kids","Men"]); assert.ok(o.player.includes("Rahim"));
 const st=MS.parseUrl(new URLSearchParams("q=M37&status=upcoming&court=Court%202&sort=bogus"));
 assert.equal(st.q,"M37"); assert.deepEqual(st.filters.status,["upcoming"]); assert.equal(st.sort,"time-asc");
 assert.equal(MS.toUrl(st).get("court"),"Court 2");
});
