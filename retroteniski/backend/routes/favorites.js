const express=require("express");
const router=express.Router();
const pool=require("../db");
const authRequired=require("../middleware/authRequired");

router.post("/:productId",authRequired,async(req,res)=>{
 await pool.query(
  "INSERT INTO favorites(user_id,product_id) VALUES($1,$2) ON CONFLICT DO NOTHING",
  [req.user.id,req.params.productId]
 );
 res.json({success:true});
});

router.get("/",authRequired,async(req,res)=>{
 const r=await pool.query(
  "SELECT p.* FROM favorites f JOIN products p ON p.id=f.product_id WHERE f.user_id=$1",
  [req.user.id]
 );
 res.json(r.rows);
});

module.exports=router;