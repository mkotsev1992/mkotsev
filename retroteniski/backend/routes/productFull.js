const express=require("express");
const router=express.Router();
const pool=require("../db");

router.get("/:id/full",async(req,res)=>{
 const p=(await pool.query("SELECT * FROM products WHERE id=$1",[req.params.id])).rows[0];
 const imgs=(await pool.query("SELECT image_url FROM product_images WHERE product_id=$1",[req.params.id])).rows;
 const sizes=(await pool.query("SELECT size,stock FROM product_sizes WHERE product_id=$1",[req.params.id])).rows;
 res.json({...p,images:imgs,sizes:sizes});
});

module.exports=router;