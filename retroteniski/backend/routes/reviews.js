const express=require("express");
const router=express.Router();
const pool=require("../db");

router.get("/:productId",async(req,res)=>{
 const r=await pool.query("SELECT * FROM reviews WHERE product_id=$1",[req.params.productId]);
 res.json(r.rows);
});

router.post("/:productId",async(req,res)=>{
 const {user_name,rating,comment}=req.body;
 await pool.query(
  "INSERT INTO reviews(product_id,user_name,rating,comment) VALUES($1,$2,$3,$4)",
  [req.params.productId,user_name,rating,comment]
 );
 res.json({success:true});
});

module.exports=router;