# SPDX-License-Identifier: AGPL-3.0-only
import http.client
import json
import tempfile
import threading
import unittest
from pathlib import Path
from server import PortalServer, init_db, tx, create_user

class PortalFlow(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp = tempfile.TemporaryDirectory()
        cls.path = init_db(Path(cls.temp.name)/"portal.sqlite3")
        with tx(cls.path) as db:
            create_user(db,"analyst@example.test","ARTEX Business","temporary-analyst-password","analyst")
        cls.server = PortalServer(("127.0.0.1",0),cls.path)
        cls.port = cls.server.server_address[1]
        cls.thread = threading.Thread(target=cls.server.serve_forever,daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join()
        cls.temp.cleanup()

    def req(self,path,body=None,cookie="",headers=None):
        request_headers={"X-Artex-Request":"1","Content-Type":"application/json"}
        if cookie: request_headers["Cookie"]=cookie
        if headers:request_headers.update(headers)
        connection=http.client.HTTPConnection("127.0.0.1",self.port,timeout=8)
        try:
            connection.request("GET" if body is None else "POST",path,
                               None if body is None else json.dumps(body),request_headers)
            response=connection.getresponse()
            content=response.read()
            result=json.loads(content) if "json" in response.getheader("Content-Type","") else content
            return response.status,result,response.getheader("Set-Cookie",""),response.getheader("Cache-Control","")
        finally:connection.close()

    def cookie(self,path,body):
        status,data,cookie,_=self.req(path,body)
        self.assertIn(status,(200,201),data)
        self.assertIn("HttpOnly",cookie)
        self.assertIn("SameSite=Strict",cookie)
        return cookie.split(";")[0],data

    def test_end_to_end_authorized_reporting(self):
        self.assertEqual(self.req("/")[0],200)
        self.assertEqual(self.req("/portal.mjs")[0],200)
        self.assertEqual(self.req("/server.py")[0],401)
        self.assertEqual(self.req("/api/requests")[0],401)
        self.assertEqual(self.req("/api/register",{"email":"x@example.test","organization":"X","password":"test-password-sufficient"},headers={"Origin":"https://evil.example"})[0],403)
        self.assertEqual(self.req("/api/register",{"email":"x@example.test","organization":"X","password":"test-password-sufficient"},headers={"X-Artex-Request":""})[0],403)
        self.assertEqual(self.req("/api/session",headers={"Host":"evil.example"})[0],403)
        first,account=self.cookie("/api/register",{"email":"one@example.test","organization":"Example One","password":"first-account-password","role":"analyst"})
        self.assertEqual(account["role"],"customer")
        second,_=self.cookie("/api/register",{"email":"two@example.test","organization":"Example Two","password":"second-account-password"})
        analyst,_=self.cookie("/api/login",{"email":"analyst@example.test","password":"temporary-analyst-password"})
        self.assertEqual(self.req("/api/login",{"email":"analyst@example.test","password":"incorrect-password"})[0],401)
        scope="Example One authorized asset inventory"
        self.assertEqual(self.req("/api/requests",{"scope":scope,"plan":"review","attested":False},first)[0],400)
        status,response,_,_=self.req("/api/requests",{"scope":scope,"plan":"review","attested":True},first)
        self.assertEqual(status,201)
        ident=response["id"];base=f"/api/requests/{ident}/"
        self.assertEqual(self.req("/api/requests",cookie=second)[1]["requests"],[])
        self.assertEqual(self.req(base+"withdraw",{},second)[0],404)
        self.assertEqual(self.req(base+"review",{"decision":"approved","verified":True,"reference":"x"},first)[0],403)
        self.assertEqual(self.req(base+"publish",{"redacted":True,"report":{}},analyst)[0],409)
        self.assertEqual(self.req(base+"review",{"decision":"approved","verified":False,"reference":"x"},analyst)[0],400)
        self.assertEqual(self.req(base+"review",{"decision":"approved","verified":True,"reference":"Signed engagement 123"},analyst)[0],200)
        item={"title":"Review access privileges","severity":"high","action":"Remove unnecessary access through approved access reviews.","owner":"IT","progress":"Open"}
        report={"client":"Example One","scope":scope,"sample":False,"entries":[item]}
        self.assertEqual(self.req(base+"publish",{"redacted":False,"report":report},analyst)[0],400)
        self.assertEqual(self.req(base+"publish",{"redacted":True,"report":{**report,"sample":True}},analyst)[0],400)
        self.assertEqual(self.req(base+"publish",{"redacted":True,"report":{**report,"scope":"unapproved"}},analyst)[0],400)
        self.assertEqual(self.req(base+"publish",{"redacted":True,"report":{**report,"entries":[{**item,"evidence":"private raw evidence"}]}},analyst)[0],400)
        self.assertEqual(self.req(base+"publish",{"redacted":True,"report":report},first)[0],403)
        self.assertEqual(self.req(base+"publish",{"redacted":True,"report":report},analyst)[0],200)
        results=self.req("/api/requests",cookie=first)[1]["requests"]
        self.assertEqual(results[0]["status"],"reported")
        self.assertEqual(results[0]["report"]["entries"],[item])
        self.assertNotIn("authorization_ref",results[0])
        self.assertEqual(self.req("/api/requests",cookie=second)[1]["requests"],[])
        self.assertEqual(self.req("/api/requests",cookie=first)[3],"no-store")
        self.assertEqual(self.req(base+"publish",{"redacted":True,"report":report},analyst)[0],409)
        self.assertEqual(self.req("/api/logout",{},first)[0],200)
        self.assertEqual(self.req("/api/requests",cookie=first)[0],401)
        with tx(self.path) as db:
            rows=db.execute("SELECT * FROM users").fetchall()
            self.assertEqual(len(rows),3)
            self.assertTrue(all("password" not in x["password_hash"] for x in rows))
            self.assertEqual(db.execute("SELECT COUNT(*) FROM requests WHERE status='reported'").fetchone()[0],1)

if __name__=="__main__":
    unittest.main()
