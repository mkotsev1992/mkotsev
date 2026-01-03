const express = require("express");
const router = express.Router();
const pool = require("../db");
const authRequired = require("../middleware/authRequired");

router.get("/my", authRequired, async (req,res)=>{
  try{
    const result = await pool.query(
      "SELECT * FROM orders WHERE user_id=$1 ORDER BY created_at DESC",
      [req.user.id]
    );
    res.json(result.rows);
  }catch(e){
    res.status(500).json({error:"Cannot load orders"});
  }
});

module.exports = router;